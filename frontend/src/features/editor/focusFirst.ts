/**
 * Referencia para el campo que debe recibir el foco al abrir un diálogo. `showModal()` decide el foco por el atributo
 * `autofocus`, y el `autoFocus` de React no lo escribe: enfoca antes de abrir, y luego el diálogo se lo lleva al botón de cerrar.
 */
export const focusFirst = (el: HTMLElement | null) => el?.setAttribute('autofocus', '')
