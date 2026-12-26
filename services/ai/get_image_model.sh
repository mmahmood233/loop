#!/bin/sh
# Downloads the photo model used for similar items (94 MB, Apache 2.0): Marqo/marqo-fashionSigLIP.
cd "$(dirname "$0")/models/image" || exit 1
sum=dae6e934667af50590c3d0ca69c7b14edc71f4df1b4f670e5ba6bc623495b691
curl -fL -o vision.tmp https://huggingface.co/Marqo/marqo-fashionSigLIP/resolve/c56244cc94f92419e8369fa71efdaf403b124ce8/onnx/vision_model_int8.onnx || exit 1
[ "$(shasum -a 256 vision.tmp | cut -d' ' -f1)" = "$sum" ] || { rm -f vision.tmp; echo "Checksum doesn't match."; exit 1; }
mv vision.tmp vision.onnx
