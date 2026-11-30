#!/usr/bin/env bash
# Copies the shared model code into the Supabase Edge Function as ES modules (the function can't read site/).
# Run after changing site/js/grib2.js or site/js/modelcore.js, then redeploy model-render.
set -eu
cd "$(dirname "$0")/.."
D=supabase/functions/model-render
for f in grib2 modelcore; do
  { echo "// GENERATED from site/js/$f.js by tests/sync-model-render.sh: do not edit here."
    echo "const module = { exports: {} };"
    cat "site/js/$f.js"
    echo "export default module.exports;"; } > "$D/$f.js"
done
echo "synced $D/grib2.js $D/modelcore.js"
