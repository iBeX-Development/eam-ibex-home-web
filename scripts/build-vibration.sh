#!/usr/bin/env bash
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
module_dir="${root_dir}/modules/vibration"
output_dir="${root_dir}/public/vibration"

if [[ ! -x "${module_dir}/node_modules/.bin/vite" ]]; then
  npm --prefix "${module_dir}" ci --no-audit --no-fund
fi

(
  cd "${module_dir}"
  node scripts/prepare-benchmark-artifact.mjs
  node scripts/prepare-reference-data.mjs
  ./node_modules/.bin/vite build --base /vibration/ --outDir "${output_dir}" --emptyOutDir
)
mv "${output_dir}/index.html" "${output_dir}/workspace.html"
node "${module_dir}/scripts/edge-archive.mjs" "${output_dir}/iot-edge.zip"
