"""CPU implementations of the selected 1D, 2D and sequence variants."""
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import DataLoader, TensorDataset
from torchvision.models import efficientnet_b0

from tree_models import softmax

MODELS = {
    "M04": ("WDCNN", "wave"),
    "M05": ("1D-ResNet", "wave"),
    "M06": ("ResNet-18 · 16-channel stem", "spectrogram"),
    "M07": ("EfficientNet-B0", "spectrogram"),
    "M08": ("CNN–Attention Hybrid", "spectrogram"),
    "M09": ("1D-CNN + BiGRU", "wave"),
    "M10": ("Time-Series Transformer", "sequence"),
}


def convolution(dimensions, channels_in, channels_out, kernel=3, stride=1):
    conv, norm = (nn.Conv1d, nn.BatchNorm1d) if dimensions == 1 else (nn.Conv2d, nn.BatchNorm2d)
    return nn.Sequential(
        conv(channels_in, channels_out, kernel, stride=stride, padding=kernel // 2, bias=False),
        norm(channels_out),
        nn.ReLU(),
    )


class ResidualBlock(nn.Module):
    def __init__(self, dimensions, channels_in, channels_out, stride):
        super().__init__()
        conv, norm = (nn.Conv1d, nn.BatchNorm1d) if dimensions == 1 else (nn.Conv2d, nn.BatchNorm2d)
        self.layers = nn.Sequential(
            convolution(dimensions, channels_in, channels_out, stride=stride),
            conv(channels_out, channels_out, 3, padding=1, bias=False),
            norm(channels_out),
        )
        self.skip = nn.Identity() if channels_in == channels_out and stride == 1 else nn.Sequential(
            conv(channels_in, channels_out, 1, stride=stride, bias=False), norm(channels_out)
        )

    def forward(self, values):
        return F.relu(self.layers(values) + self.skip(values))


def residual_network(dimensions):
    pool = nn.MaxPool1d if dimensions == 1 else nn.MaxPool2d
    average = nn.AdaptiveAvgPool1d if dimensions == 1 else nn.AdaptiveAvgPool2d
    layers = [convolution(dimensions, 1, 16, kernel=7, stride=2), pool(3, stride=2, padding=1)]
    channels_in = 16
    for channels_out in (16, 32, 64, 128):
        layers.extend([
            ResidualBlock(dimensions, channels_in, channels_out, 1 if channels_in == channels_out else 2),
            ResidualBlock(dimensions, channels_out, channels_out, 1),
        ])
        channels_in = channels_out
    return nn.Sequential(*layers, average(1), nn.Flatten(), nn.Linear(128, 3))


def wdcnn():
    return nn.Sequential(
        nn.Conv1d(1, 16, 64, stride=16, padding=24, bias=False), nn.BatchNorm1d(16), nn.ReLU(),
        nn.MaxPool1d(2), convolution(1, 16, 32), nn.MaxPool1d(2),
        convolution(1, 32, 48), nn.MaxPool1d(2), convolution(1, 48, 64), nn.MaxPool1d(2),
        convolution(1, 64, 64), nn.AdaptiveAvgPool1d(1), nn.Flatten(), nn.Linear(64, 3),
    )


class AttentionClassifier(nn.Module):
    def __init__(self, spectral):
        super().__init__()
        self.spectral = spectral
        self.encode = nn.Sequential(
            convolution(2, 1, 16, stride=2), convolution(2, 16, 32, stride=2), nn.AvgPool2d(2)
        ) if spectral else nn.Linear(18, 32)
        self.position = nn.Parameter(torch.randn(1, 64 if spectral else 8, 32) * .02)
        block = nn.TransformerEncoderLayer(
            d_model=32, nhead=4, dim_feedforward=64, dropout=.1, batch_first=True, norm_first=True,
        )
        self.attention = nn.TransformerEncoder(block, num_layers=2, enable_nested_tensor=False)
        self.predict = nn.Sequential(nn.LayerNorm(32), nn.Linear(32, 3))

    def forward(self, values):
        tokens = self.encode(values)
        if self.spectral:
            tokens = tokens.flatten(2).transpose(1, 2)
        return self.predict(self.attention(tokens + self.position).mean(dim=1))


class Crnn(nn.Module):
    def __init__(self):
        super().__init__()
        self.encode = nn.Sequential(
            convolution(1, 1, 16, kernel=15, stride=4), convolution(1, 16, 32, stride=2),
            nn.AdaptiveAvgPool1d(1), nn.Flatten(),
        )
        self.temporal = nn.GRU(32, 24, batch_first=True, bidirectional=True)
        self.predict = nn.Linear(48, 3)

    def forward(self, values):
        features = self.encode(values.reshape(-1, 1, 512)).reshape(values.size(0), 8, 32)
        initial = values.new_zeros(2, values.size(0), 24)
        _, state = self.temporal(features, initial)
        return self.predict(state.transpose(0, 1).reshape(values.size(0), 48))


def build(model_id):
    if model_id == "M04":
        return wdcnn()
    if model_id in ("M05", "M06"):
        return residual_network(1 if model_id == "M05" else 2)
    if model_id == "M07":
        model = efficientnet_b0(weights=None, num_classes=3)
        model.features[0][0] = nn.Conv2d(1, 32, 3, stride=2, padding=1, bias=False)
        return model
    if model_id in ("M08", "M10"):
        return AttentionClassifier(spectral=model_id == "M08")
    if model_id == "M09":
        return Crnn()
    raise ValueError(f"Unsupported model {model_id}")


def fit(model_id, train, calibration, validation, seed, artifact: Path, epochs=10):
    from onnx import checker

    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.backends.mha.set_fastpath_enabled(False)
    torch.manual_seed(seed)
    _, input_key = MODELS[model_id]
    model = build(model_id)
    optimizer = torch.optim.AdamW(model.parameters(), lr=.002, weight_decay=1e-3)
    dataset = TensorDataset(torch.from_numpy(train[input_key]), torch.from_numpy(train["labels"]))
    batches = DataLoader(dataset, batch_size=24, shuffle=True, drop_last=False,
                         generator=torch.Generator().manual_seed(seed))
    losses = []
    for _ in range(epochs):
        model.train()
        total = 0.
        for inputs, labels in batches:
            optimizer.zero_grad(set_to_none=True)
            loss = F.cross_entropy(model(inputs), labels)
            if not torch.isfinite(loss):
                raise ValueError(f"Non-finite loss in {model_id}")
            loss.backward()
            optimizer.step()
            total += loss.item() * len(inputs)
        losses.append(total / len(dataset))
    model.eval()
    with torch.no_grad():
        reference = torch.cat([model(torch.from_numpy(batch)) for batch in np.array_split(validation[input_key], 6)]).numpy()
        cal = torch.cat([model(torch.from_numpy(batch)) for batch in np.array_split(calibration[input_key], 6)]).numpy()
        torch.onnx.export(
            model, torch.from_numpy(train[input_key][:2]), str(artifact), opset_version=17, dynamo=False,
            input_names=["input"], output_names=["logits"], dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}},
        )
    checker.check_model(str(artifact), full_check=True)
    # The browser independently executes all held-out rows and compares the
    # result to these native predictions. Export validation itself stays local.
    return softmax(cal), softmax(reference), {
        "epochs": epochs,
        "loss": losses,
        "parameters": sum(parameter.numel() for parameter in model.parameters()),
    }
