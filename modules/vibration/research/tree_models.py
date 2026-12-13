"""Fit the native CPU models and export their learned trees for exact browser inference."""
import json
import time

import numpy as np
from sklearn.ensemble import IsolationForest, RandomForestClassifier

MODELS = {"M01": "XGBoost", "M02": "LightGBM", "M03": "Random Forest", "M11": "Isolation Forest"}


def tree_depth(size):
    if size <= 1:
        return 0.0
    if size == 2:
        return 1.0
    return float(2 * (np.log(size - 1) + np.euler_gamma) - 2 * (size - 1) / size)


def sklearn_tree(estimator, leaf, feature_indices=None):
    tree = estimator.tree_
    return [
        leaf(tree, i) if left == -1 else [
            int(tree.feature[i] if feature_indices is None else feature_indices[tree.feature[i]]),
            float(tree.threshold[i]), int(left), int(tree.children_right[i]),
        ]
        for i, left in enumerate(tree.children_left)
    ]


def xgb_tree(source):
    # Keep the native float32 threshold and the exact '<' comparison.
    nodes = {}
    pending = [json.loads(source)]
    while pending:
        node = pending.pop()
        if "leaf" in node:
            nodes[node["nodeid"]] = float(node["leaf"])
        else:
            nodes[node["nodeid"]] = [
                int(node["split"].removeprefix("f")), float(np.float32(node["split_condition"])),
                node["yes"], node["no"],
            ]
            pending.extend(node["children"])
    return [nodes[i] for i in range(len(nodes))]


def lgb_tree(root):
    nodes = []

    def flatten(node):
        index = len(nodes)
        nodes.append(None)
        if "leaf_value" in node:
            nodes[index] = node["leaf_value"]
        else:
            if node["decision_type"] != "<=":
                raise ValueError("Only numeric LightGBM trees can be exported")
            left, right = flatten(node["left_child"]), flatten(node["right_child"])
            nodes[index] = [node["split_feature"], node["threshold"], left, right]
        return index

    flatten(root)
    return nodes


def route_tree(nodes, samples, strict=False, vector_leaf=False):
    values = []
    for row in samples:
        index = 0
        while True:
            node = nodes[index]
            if isinstance(node, dict):
                values.append(node["probabilities"])
                break
            if not isinstance(node, list) or vector_leaf and len(node) != 4:
                values.append(node)
                break
            feature, threshold, left, right = node
            goes_left = row[feature] < threshold if strict else row[feature] <= threshold
            index = left if goes_left else right
    return np.asarray(values)


def evaluate_portable(model, samples):
    kind, trees = model["kind"], model["trees"]
    if kind == "forest":
        return np.mean([route_tree(tree, samples, vector_leaf=True) for tree in trees], axis=0)
    if kind == "isolation":
        depth = np.mean([route_tree(tree, samples) for tree in trees], axis=0)
        return 2 ** (-depth / model["pathNormalization"])
    classes = model.get("classCount", 3)
    scores = np.zeros((len(samples), classes))
    for i, tree in enumerate(trees):
        scores[:, i % classes] += route_tree(tree, samples, strict=kind == "xgboost")
    return softmax(scores)


def softmax(values):
    exp = np.exp(values - values.max(axis=1, keepdims=True))
    return exp / exp.sum(axis=1, keepdims=True)


def fit(model_id, train, calibration, validation, seed, fit_gate=None):
    x, y = train["features"], train["labels"]
    if model_id == "M01":
        from xgboost import XGBClassifier
        estimator = XGBClassifier(
            objective="multi:softprob", n_estimators=72, max_depth=3,
            learning_rate=.08, base_score=.5, tree_method="hist", n_jobs=1, random_state=seed,
        )
    elif model_id == "M02":
        from lightgbm import LGBMClassifier
        estimator = LGBMClassifier(
            objective="multiclass", n_estimators=72, num_leaves=12, max_depth=4,
            learning_rate=.08, min_child_samples=8, verbosity=-1, n_jobs=1, random_state=seed,
        )
    elif model_id == "M03":
        estimator = RandomForestClassifier(
            n_estimators=144, max_depth=9, min_samples_leaf=2,
            n_jobs=1, random_state=seed, class_weight="balanced",
        )
    elif model_id == "M11":
        estimator = IsolationForest(n_estimators=100, max_samples="auto", n_jobs=1, random_state=seed)
    else:
        raise ValueError(f"Unsupported model {model_id}")

    if fit_gate is not None:
        (fit_gate / model_id).touch()
        deadline = time.monotonic() + 60
        while any(not (fit_gate / key).exists() for key in ("M01", "M02", "M03")):
            if time.monotonic() >= deadline:
                raise TimeoutError("Parallel baseline jobs did not all reach fit")
            time.sleep(.005)
    if model_id == "M11":
        estimator.fit(x[y == 0])
        trees = []
        for tree, columns in zip(estimator.estimators_, estimator.estimators_features_):
            depths = tree.tree_.compute_node_depths()
            trees.append(sklearn_tree(tree, lambda native, i: float(
                depths[i] - 1 + tree_depth(native.n_node_samples[i])), columns))
        portable = {"kind": "isolation", "trees": trees, "pathNormalization": tree_depth(estimator.max_samples_)}
        native = -estimator.score_samples(validation["features"])
        portable["featureImportance"] = None
    else:
        estimator.fit(x, y)
        if model_id == "M01":
            portable = {"kind": "xgboost", "trees": [xgb_tree(item) for item in estimator.get_booster().get_dump(dump_format="json")]}
            native = estimator.predict_proba(validation["features"])
        elif model_id == "M02":
            native = estimator.booster_.predict(validation["features"])
            portable = {"kind": "lightgbm", "trees": [
                lgb_tree(item["tree_structure"]) for item in estimator.booster_.dump_model()["tree_info"]
            ]}
        else:
            native = estimator.predict_proba(validation["features"])
            def forest_leaf(native, index):
                values = native.value[index, 0]
                return {"probabilities": (values / values.sum()).tolist()}

            portable = {"kind": "forest", "trees": [sklearn_tree(tree, forest_leaf)
                                                      for tree in estimator.estimators_]}
        values = estimator.feature_importances_
        portable["featureImportance"] = (values / values.sum().clip(1e-12)).tolist()
    if model_id != "M11":
        portable["classCount"] = len(estimator.classes_)
    replay = evaluate_portable(portable, validation["features"])
    if not np.allclose(native, replay, rtol=1e-5, atol=1e-6):
        raise ValueError(f"Browser tree weights differ from native {model_id}: {np.max(np.abs(native-replay))}")
    return portable, evaluate_portable(portable, calibration["features"]), replay


def aggregate(values, manifest):
    index = 0
    trials = []
    for row in manifest:
        end = index + row["rows"]
        trials.append(values[index:end].mean(axis=0))
        index = end
    if index != len(values):
        raise ValueError("Prediction rows differ from the pinned trial manifest")
    return np.asarray(trials)


def temperature(probabilities, labels):
    logits = np.log(probabilities.clip(1e-12))
    candidates = np.geomspace(.25, 4, 41)
    losses = [-np.log(softmax(logits / temp)[np.arange(len(labels)), labels].clip(1e-12)).mean()
              for temp in candidates]
    return float(candidates[int(np.argmin(losses))])


def calibrated(probabilities, temp):
    return softmax(np.log(probabilities.clip(1e-12)) / temp)
