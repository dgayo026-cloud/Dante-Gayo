#!/bin/zsh -l
# Doble clic en el Finder: pone al día Entre Líneas y la abre en el navegador. Si ya estaba abierta, la enseña; si era una versión anterior, la cambia por esta.
# El nombre va sin tilde a propósito: el Mac y Git escriben las tildes de dos maneras, y el archivo podría salir repetido.
cd "${0:A:h}" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin" GIT_TERMINAL_PROMPT=0
print "\n  Buscando una versión nueva…\n"
git pull --quiet --ff-only || print "\n  No se ha podido actualizar (¿hay conexión?). Abro la versión que ya tienes.\n"
make abrir
print "\n  Ya puedes cerrar esta ventana.\n"
