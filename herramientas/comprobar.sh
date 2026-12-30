#!/bin/sh
# Antes de instalar: mira que esté lo que hace falta y, si no, dice qué hacer. Lo llaman `make instalar`, `abrir`, `demo` y `modelos`.
falta() { printf '\n%s\n' "$1"; exit 1; }

if [ "$(uname -s)" = "Darwin" ]; then
    # Con Rosetta, `uname -m` dice x86_64 también en un chip de Apple: se pregunta al procesador.
    [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ] || falta "Este Mac tiene procesador Intel. Una de las piezas del análisis (ONNX Runtime) ya no se publica para él, así que la instalación fallaría."
    version=$(sw_vers -productVersion)
    [ "${version%%.*}" -ge 15 ] || falta "Tienes macOS $version y hace falta macOS 15 o posterior. Actualízalo en Ajustes del Sistema › General › Actualización de software."
    como="Escribe: HOMEBREW_NO_ASK=1 brew install ffmpeg uv node
Si responde «command not found: brew», instala antes Homebrew: está explicado en README.md, apartado Instalar."
else
    como="En Ubuntu: sudo apt install ffmpeg · uv: https://docs.astral.sh/uv/ · Node.js 22: https://nodejs.org"
fi

ausentes=""
for programa in ffmpeg ffprobe uv node npm; do
    command -v "$programa" >/dev/null 2>&1 || ausentes="$ausentes $programa"
done
[ -z "$ausentes" ] || falta "Falta por instalar:$ausentes
$como"

# Con un Node anterior la interfaz no se puede compilar, y el error que sale no lo explica.
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 22) ? 0 : 1)' 2>/dev/null ||
    falta "Tienes Node $(node -v 2>/dev/null) y hace falta el 22.22 o posterior.
$como"
