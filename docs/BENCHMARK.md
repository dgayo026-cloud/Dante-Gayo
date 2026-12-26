# Benchmark

Generado con `make bench`. No lo edites a mano: se reescribe entero.

**Todo el material es sintético**, dibujado por la propia aplicación y con verdad conocida. Acredita sincronía, fórmulas, flujo y comparaciones entre configuraciones. **No dice nada de la calidad en un vídeo real de grada**: eso solo lo acredita un vídeo de grada.

`reparto` separa los escenarios con los que se ajustaron los umbrales de los reservados para evaluar.

Equipo: Linux x86_64, 4 núcleos, Python 3.13.18, cálculo en CPUExecutionProvider.

## Sincronía y cortes

Cada vídeo lleva el número de fotograma dibujado; se lee en la copia de reproducción y en cada clip exportado. Debe haber cero fotogramas cambiados.

Medido el 2026-12-26, modo completo, 135,1 s.

| variante | fotogramas | fotogramas mal en copia | clips | clips mal | deriva max ms | s por clip |
|---|---|---|---|---|---|---|
| 25 fps | 500 | 0 | 10 | 0 | 0,0 | 0,37 |
| 50 fps | 1000 | 0 | 10 | 0 | 0,0 | 0,42 |
| 29,97 fps | 599 | 0 | 10 | 0 | 0,0 | 0,36 |
| frecuencia variable | 483 | 0 | 10 | 0 | 0,0 | 0,36 |
| vertical con rotación 90° | 600 | 0 | 10 | 0 | 0,0 | 0,4 |
| rotación 180° | 600 | 0 | 10 | 0 | 0,0 | 0,35 |
| empieza en 1,48 s | 488 | 0 | 10 | 0 | 0,0 | 0,37 |
| sin audio | 500 | 0 | 10 | 0 | 0,0 | 0,27 |


## Posición en el campo

Error en metros de los pies proyectados al campo, según lo lejos que esté el instante del fotograma calibrado. Las referencias se marcan con la precisión de la simulación, no a mano.

Medido el 2026-12-26, modo completo, 196,4 s.

| escenario | reparto | referencias | cobertura | s | mediana ≤1 s | p95 ≤1 s | mediana 1–5 s | p95 1–5 s | mediana >5 s | p95 >5 s |
|---|---|---|---|---|---|---|---|---|---|---|
| fijo | ajuste | 15 | 1,0 | 0,0 | 0,08 | 0,32 | 0,08 | 0,33 | 0,09 | 0,32 |
| paneo | ajuste | 10 | 1,0 | 8,7 | 0,09 | 0,54 | 0,09 | 0,37 | 0,08 | 0,45 |
| movil | ajuste | 10 | 1,0 | 9,1 | 0,26 | 0,71 | 0,23 | 1,31 | 0,26 | 1,12 |
| lejano | ajuste | 33 | 1,0 | 0,0 | 0,15 | 0,27 | 0,15 | 0,27 | 0,17 | 0,28 |
| f7 | ajuste | 18 | 1,0 | 8,4 | 0,17 | 0,31 | 0,16 | 0,32 | 0,15 | 0,73 |
| reservado | evaluacion | 10 | 1,0 | 13,3 | 0,26 | 1,0 | 0,19 | 0,75 | 0,18 | 0,79 |

- unidad: metros

## Detección y seguimiento

Detección y seguimiento frente a la verdad de la simulación. IDF1 mide si cada persona conserva su identidad.

Medido el 2026-12-26, modo completo, 386,1 s.

| escenario | reparto | detector | seguimiento | prec personas | sens jugador | sens arbitro | error pie alturas | iou mediano | prec candidatos balon | sens candidatos balon | idf1 | tiempo bien seguido | saltos a otro min | saltos a rival min | en otra persona | cortes de pista min | pistas | equipo acierto | equipo sin asignar | prec arbitro | sens arbitro pista | prec balon | sens balon | balon inventado | s por minuto |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fijo | ajuste | basico | sort | 0,967 | 0,925 | 0,965 | 0,055 | 0,777 | 0,723 | 0,47 | 0,779 | 0,933 | 48,2 | 24,1 | 0,017 | 120,5 | 52 | 1,0 | 0,0 | 1,0 | 0,995 | 0,924 | 0,485 | 0,0 | 43,5 |
| fijo | ajuste | basico | dos_etapas | 0,967 | 0,925 | 0,965 | 0,055 | 0,777 | 0,723 | 0,47 | 0,802 | 0,939 | 27,1 | 3,0 | 0,016 | 84,3 | 43 | 1,0 | 0,003 | 1,0 | 1,0 | 0,924 | 0,485 | 0,0 | 44,3 |
| fijo | ajuste | basico | sin_barrera | 0,967 | 0,925 | 0,965 | 0,055 | 0,777 | 0,723 | 0,47 | 0,808 | 0,938 | 33,1 | 9,0 | 0,025 | 72,3 | 40 | 1,0 | 0,0 | 1,0 | 1,0 | 0,924 | 0,485 | 0,0 | 44,2 |
| paneo | ajuste | basico | sort | 0,942 | 0,898 | 0,965 | 0,045 | 0,785 | 0,845 | 0,735 | 0,438 | 0,771 | 36,1 | 24,1 | 0,022 | 183,7 | 75 | 1,0 | 0,016 | 1,0 | 1,0 | 0,931 | 0,745 | 0,0 | 46,7 |
| paneo | ajuste | basico | dos_etapas | 0,942 | 0,898 | 0,965 | 0,045 | 0,785 | 0,845 | 0,735 | 0,652 | 0,92 | 30,1 | 6,0 | 0,028 | 81,3 | 48 | 1,0 | 0,002 | 1,0 | 1,0 | 0,931 | 0,745 | 0,0 | 47,6 |
| paneo | ajuste | basico | sin_barrera | 0,942 | 0,898 | 0,965 | 0,045 | 0,785 | 0,845 | 0,735 | 0,667 | 0,918 | 30,1 | 6,0 | 0,033 | 57,2 | 41 | 1,0 | 0,0 | 1,0 | 1,0 | 0,931 | 0,745 | 0,0 | 47,6 |
| movil | ajuste | basico | sort | 0,929 | 0,944 | 0,894 | 0,052 | 0,781 | 0,753 | 0,471 | 0,376 | 0,791 | 42,1 | 39,1 | 0,031 | 355,1 | 137 | 1,0 | 0,02 | 1,0 | 0,606 | 0,835 | 0,458 | 0,129 | 46,7 |
| movil | ajuste | basico | dos_etapas | 0,929 | 0,944 | 0,894 | 0,052 | 0,781 | 0,753 | 0,471 | 0,779 | 0,954 | 6,0 | 6,0 | 0,004 | 69,2 | 52 | 1,0 | 0,01 | 1,0 | 1,0 | 0,835 | 0,458 | 0,129 | 47,7 |
| movil | ajuste | basico | sin_barrera | 0,929 | 0,944 | 0,894 | 0,052 | 0,781 | 0,753 | 0,471 | 0,818 | 0,949 | 21,1 | 21,1 | 0,018 | 54,2 | 41 | 1,0 | 0,011 | 1,0 | 1,0 | 0,835 | 0,458 | 0,129 | 47,5 |
| lejano | ajuste | basico | sort | 0,95 | 0,942 | 0,895 | 0,063 | 0,742 | 0,362 | 0,49 | 0,826 | 0,942 | 21,1 | 15,1 | 0,004 | 69,3 | 43 | 1,0 | 0,001 | 1,0 | 0,778 | 0,713 | 0,485 | 0,0 | 29,6 |
| lejano | ajuste | basico | dos_etapas | 0,95 | 0,942 | 0,895 | 0,063 | 0,742 | 0,362 | 0,49 | 0,857 | 0,946 | 9,0 | 0,0 | 0,007 | 45,2 | 39 | 1,0 | 0,002 | 1,0 | 0,915 | 0,713 | 0,485 | 0,0 | 31,1 |
| lejano | ajuste | basico | sin_barrera | 0,95 | 0,942 | 0,895 | 0,063 | 0,742 | 0,362 | 0,49 | 0,885 | 0,948 | 9,0 | 0,0 | 0,017 | 18,1 | 29 | 1,0 | 0,0 | 1,0 | 1,0 | 0,713 | 0,485 | 0,0 | 31,1 |
| cortes | ajuste | basico | sort | 0,93 | 0,929 | 0,915 | 0,046 | 0,776 | 0,633 | 0,524 | 0,326 | 0,887 | 12,0 | 7,5 | 0,017 | 91,7 | 96 | 1,0 | 0,0 | 1,0 | 1,0 | 0,885 | 0,577 | 0,088 | 37,6 |
| cortes | ajuste | basico | dos_etapas | 0,93 | 0,929 | 0,915 | 0,046 | 0,776 | 0,633 | 0,524 | 0,342 | 0,941 | 7,5 | 7,5 | 0,002 | 75,2 | 91 | 1,0 | 0,003 | 1,0 | 1,0 | 0,885 | 0,577 | 0,088 | 38,2 |
| cortes | ajuste | basico | sin_barrera | 0,93 | 0,929 | 0,915 | 0,046 | 0,776 | 0,633 | 0,524 | 0,34 | 0,942 | 10,5 | 4,5 | 0,014 | 69,1 | 84 | 1,0 | 0,0 | 1,0 | 1,0 | 0,885 | 0,577 | 0,088 | 38,2 |
| colores | ajuste | basico | sort | 0,943 | 0,915 | 0,97 | 0,045 | 0,781 | 0,987 | 0,77 | 0,392 | 0,89 | 45,2 | 45,2 | 0,025 | 186,7 | 77 | 1,0 | 0,02 | 1,0 | 1,0 | 0,917 | 0,83 | 0,0 | 45,1 |
| colores | ajuste | basico | dos_etapas | 0,943 | 0,915 | 0,97 | 0,045 | 0,781 | 0,987 | 0,77 | 0,767 | 0,935 | 36,1 | 36,1 | 0,015 | 57,2 | 43 | 1,0 | 0,0 | 1,0 | 1,0 | 0,917 | 0,83 | 0,0 | 45,8 |
| colores | ajuste | basico | sin_barrera | 0,943 | 0,915 | 0,97 | 0,045 | 0,781 | 0,987 | 0,77 | 0,737 | 0,934 | 45,2 | 45,2 | 0,03 | 60,2 | 42 | 1,0 | 0,008 | 1,0 | 1,0 | 0,917 | 0,83 | 0,0 | 45,8 |
| noche | ajuste | basico | sort | 0,95 | 0,914 | 0,333 | 0,035 | 0,735 | 0,213 | 0,718 | 0,479 | 0,751 | 63,3 | 45,2 | 0,033 | 168,7 | 67 | 1,0 | 0,001 | 0,982 | 1,0 | 0,732 | 0,571 | 0,152 | 51,3 |
| noche | ajuste | basico | dos_etapas | 0,95 | 0,914 | 0,333 | 0,035 | 0,735 | 0,213 | 0,718 | 0,795 | 0,891 | 21,1 | 18,1 | 0,018 | 54,2 | 38 | 1,0 | 0,0 | 1,0 | 1,0 | 0,732 | 0,571 | 0,152 | 51,8 |
| noche | ajuste | basico | sin_barrera | 0,95 | 0,914 | 0,333 | 0,035 | 0,735 | 0,213 | 0,718 | 0,79 | 0,893 | 27,1 | 18,1 | 0,026 | 51,2 | 37 | 1,0 | 0,0 | 1,0 | 1,0 | 0,732 | 0,571 | 0,152 | 51,8 |
| sin_balon | ajuste | basico | sort | 0,961 | 0,92 | 0,869 | 0,043 | 0,791 | 0,0 | — | 0,378 | 0,783 | 66,3 | 60,2 | 0,053 | 210,8 | 80 | 1,0 | 0,021 | 1,0 | 1,0 | — | — | — | 44,7 |
| sin_balon | ajuste | basico | dos_etapas | 0,961 | 0,92 | 0,869 | 0,043 | 0,791 | 0,0 | — | 0,668 | 0,949 | 21,1 | 15,1 | 0,012 | 84,3 | 44 | 1,0 | 0,005 | 1,0 | 1,0 | — | — | — | 45,1 |
| sin_balon | ajuste | basico | sin_barrera | 0,961 | 0,92 | 0,869 | 0,043 | 0,791 | 0,0 | — | 0,663 | 0,945 | 27,1 | 21,1 | 0,031 | 84,3 | 41 | 1,0 | 0,0 | 1,0 | 1,0 | — | — | — | 45,1 |
| reservado | evaluacion | basico | sort | 0,943 | 0,923 | 0,9 | 0,048 | 0,777 | 0,699 | 0,51 | 0,424 | 0,815 | 57,2 | 45,2 | 0,013 | 277,1 | 103 | 1,0 | 0,044 | 1,0 | 1,0 | 0,776 | 0,38 | 0,0 | 45,3 |
| reservado | evaluacion | basico | dos_etapas | 0,943 | 0,923 | 0,9 | 0,048 | 0,777 | 0,699 | 0,51 | 0,727 | 0,94 | 0,0 | 0,0 | 0,003 | 75,3 | 55 | 1,0 | 0,005 | 1,0 | 0,95 | 0,776 | 0,38 | 0,0 | 46,2 |
| reservado | evaluacion | basico | sin_barrera | 0,943 | 0,923 | 0,9 | 0,048 | 0,777 | 0,699 | 0,51 | 0,773 | 0,936 | 24,1 | 15,1 | 0,021 | 66,3 | 46 | 1,0 | 0,0 | 1,0 | 0,99 | 0,776 | 0,38 | 0,0 | 46,1 |
| reservado_fijo | evaluacion | basico | sort | 0,957 | 0,95 | 0,94 | 0,054 | 0,759 | 0,632 | 0,515 | 0,758 | 0,953 | 36,1 | 24,1 | 0,026 | 81,3 | 50 | 1,0 | 0,0 | 1,0 | 1,0 | 0,816 | 0,465 | 0,0 | 41,5 |
| reservado_fijo | evaluacion | basico | dos_etapas | 0,957 | 0,95 | 0,94 | 0,054 | 0,759 | 0,632 | 0,515 | 0,864 | 0,964 | 24,1 | 15,1 | 0,005 | 69,3 | 47 | 1,0 | 0,004 | 1,0 | 1,0 | 0,816 | 0,465 | 0,0 | 42,3 |
| reservado_fijo | evaluacion | basico | sin_barrera | 0,957 | 0,95 | 0,94 | 0,054 | 0,759 | 0,632 | 0,515 | 0,848 | 0,96 | 30,1 | 21,1 | 0,013 | 54,2 | 41 | 1,0 | 0,0 | 1,0 | 1,0 | 0,816 | 0,465 | 0,0 | 42,2 |
| f7 | ajuste | basico | sort | 0,919 | 0,868 | 0,884 | 0,043 | 0,772 | 0,699 | 0,327 | 0,462 | 0,823 | 24,1 | 21,1 | 0,063 | 141,6 | 64 | 1,0 | 0,0 | 1,0 | 0,99 | 0,791 | 0,34 | 0,0 | 41,9 |
| f7 | ajuste | basico | dos_etapas | 0,919 | 0,868 | 0,884 | 0,043 | 0,772 | 0,699 | 0,327 | 0,593 | 0,887 | 6,0 | 0,0 | 0,032 | 90,4 | 53 | 1,0 | 0,007 | 1,0 | 1,0 | 0,791 | 0,34 | 0,0 | 42,9 |
| f7 | ajuste | basico | sin_barrera | 0,919 | 0,868 | 0,884 | 0,043 | 0,772 | 0,699 | 0,327 | 0,627 | 0,883 | 30,1 | 21,1 | 0,067 | 84,3 | 45 | 1,0 | 0,033 | 1,0 | 1,0 | 0,791 | 0,34 | 0,0 | 42,8 |
| paneo | ajuste | rapido | sort | 0,987 | 0,976 | 0,938 | 0,057 | 0,801 | 0,933 | 0,875 | 0,603 | 0,794 | 60,9 | 22,8 | 0,025 | 182,7 | 32 | 1,0 | 0,0 | 1,0 | 1,0 | 0,983 | 0,922 | 0,0 | 117,3 |
| paneo | ajuste | rapido | dos_etapas | 0,987 | 0,976 | 0,938 | 0,057 | 0,801 | 0,933 | 0,875 | 0,909 | 0,985 | 15,2 | 0,0 | 0,038 | 38,1 | 19 | 1,0 | 0,0 | 1,0 | 1,0 | 0,983 | 0,922 | 0,0 | 117,7 |
| paneo | ajuste | rapido | sin_barrera | 0,987 | 0,976 | 0,938 | 0,057 | 0,801 | 0,933 | 0,875 | 0,903 | 0,979 | 15,2 | 0,0 | 0,04 | 38,1 | 19 | 1,0 | 0,0 | 1,0 | 1,0 | 0,983 | 0,922 | 0,0 | 117,7 |
| lejano | ajuste | rapido | sort | 0,946 | 0,91 | 0,859 | 0,081 | 0,726 | 0,037 | 0,031 | 0,851 | 0,915 | 22,8 | 15,2 | 0,005 | 106,6 | 34 | 1,0 | 0,002 | 0,0 | 0,0 | 0,0 | 0,0 | 0,0 | 117,8 |
| lejano | ajuste | rapido | dos_etapas | 0,946 | 0,91 | 0,859 | 0,081 | 0,726 | 0,037 | 0,031 | 0,89 | 0,914 | 15,2 | 0,0 | 0,02 | 45,7 | 28 | 1,0 | 0,0 | 0,0 | 0,0 | 0,0 | 0,0 | 0,0 | 118,6 |
| lejano | ajuste | rapido | sin_barrera | 0,946 | 0,91 | 0,859 | 0,081 | 0,726 | 0,037 | 0,031 | 0,884 | 0,911 | 15,2 | 0,0 | 0,019 | 38,1 | 26 | 1,0 | 0,0 | 1,0 | 1,0 | 0,0 | 0,0 | 0,0 | 118,7 |
| reservado | evaluacion | rapido | sort | 0,983 | 0,972 | 0,938 | 0,061 | 0,803 | 0,725 | 0,781 | 0,798 | 0,753 | 22,8 | 22,8 | 0,014 | 60,9 | 26 | 1,0 | 0,0 | 1,0 | 1,0 | 1,0 | 0,953 | 0,0 | 122,1 |
| reservado | evaluacion | rapido | dos_etapas | 0,983 | 0,972 | 0,938 | 0,061 | 0,803 | 0,725 | 0,781 | 0,965 | 0,981 | 0,0 | 0,0 | 0,011 | 22,8 | 25 | 1,0 | 0,004 | 1,0 | 1,0 | 1,0 | 0,953 | 0,0 | 122,7 |
| reservado | evaluacion | rapido | sin_barrera | 0,983 | 0,972 | 0,938 | 0,061 | 0,803 | 0,725 | 0,781 | 0,969 | 0,982 | 60,9 | 30,5 | 0,017 | 45,7 | 23 | 1,0 | 0,0 | 1,0 | 1,0 | 1,0 | 0,953 | 0,0 | 122,5 |
| paneo | ajuste | detallado | sort | 0,988 | 0,979 | 0,963 | 0,056 | 0,801 | 1,0 | 0,738 | 0,634 | 0,895 | 53,0 | 37,9 | 0,04 | 174,2 | 33 | 1,0 | 0,0 | 1,0 | 1,0 | 0,963 | 0,963 | 0,0 | 358,2 |
| paneo | ajuste | detallado | dos_etapas | 0,988 | 0,979 | 0,963 | 0,056 | 0,801 | 1,0 | 0,738 | 0,922 | 0,985 | 7,6 | 7,6 | 0,011 | 37,9 | 20 | 1,0 | 0,0 | 1,0 | 1,0 | 0,963 | 0,963 | 0,0 | 358,6 |
| paneo | ajuste | detallado | sin_barrera | 0,988 | 0,979 | 0,963 | 0,056 | 0,801 | 1,0 | 0,738 | 0,915 | 0,99 | 7,6 | 7,6 | 0,013 | 37,9 | 20 | 1,0 | 0,0 | 1,0 | 1,0 | 0,963 | 0,963 | 0,0 | 358,6 |
| lejano | ajuste | detallado | sort | 0,947 | 0,886 | 0,875 | 0,079 | 0,721 | 0,0 | 0,0 | 0,804 | 0,912 | 7,6 | 7,6 | 0,001 | 113,6 | 38 | 1,0 | 0,0 | 0,0 | 0,0 | — | 0,0 | — | 368,5 |
| lejano | ajuste | detallado | dos_etapas | 0,947 | 0,886 | 0,875 | 0,079 | 0,721 | 0,0 | 0,0 | 0,857 | 0,908 | 7,6 | 0,0 | 0,013 | 60,6 | 32 | 1,0 | 0,001 | 1,0 | 0,823 | — | 0,0 | — | 370,1 |
| lejano | ajuste | detallado | sin_barrera | 0,947 | 0,886 | 0,875 | 0,079 | 0,721 | 0,0 | 0,0 | 0,854 | 0,904 | 15,2 | 0,0 | 0,014 | 60,6 | 30 | 1,0 | 0,0 | 1,0 | 0,816 | — | 0,0 | — | 369,4 |
| reservado | evaluacion | detallado | sort | 0,986 | 0,983 | 0,963 | 0,057 | 0,797 | 1,0 | 0,562 | 0,799 | 0,918 | 53,0 | 53,0 | 0,081 | 90,9 | 29 | 1,0 | 0,0 | 1,0 | 1,0 | 1,0 | 0,65 | 0,0 | 377,7 |
| reservado | evaluacion | detallado | dos_etapas | 0,986 | 0,983 | 0,963 | 0,057 | 0,797 | 1,0 | 0,562 | 0,977 | 0,994 | 0,0 | 0,0 | 0,008 | 15,2 | 25 | 0,999 | 0,0 | 1,0 | 1,0 | 1,0 | 0,65 | 0,0 | 378,3 |
| reservado | evaluacion | detallado | sin_barrera | 0,986 | 0,983 | 0,963 | 0,057 | 0,797 | 1,0 | 0,562 | 0,984 | 0,994 | 0,0 | 0,0 | 0,012 | 7,6 | 24 | 0,999 | 0,0 | 1,0 | 1,0 | 1,0 | 0,65 | 0,0 | 378,4 |

### Resumen: media de los escenarios por configuración

| detector | seguimiento | reparto | escenarios | idf1 | tiempo bien seguido | saltos a otro min | saltos a rival min | en otra persona | cortes de pista min | pistas |
|---|---|---|---|---|---|---|---|---|---|---|
| basico | sort | ajuste | 9 | 0,495 | 0,841 | 39,822 | 31,289 | 0,029 | 169,789 | 76,778 |
| basico | dos_etapas | ajuste | 9 | 0,695 | 0,929 | 18,222 | 10,2 | 0,015 | 71,256 | 50,111 |
| basico | sin_barrera | ajuste | 9 | 0,704 | 0,928 | 25,922 | 16,233 | 0,029 | 61,211 | 44,444 |
| basico | sort | evaluacion | 2 | 0,591 | 0,884 | 46,65 | 34,65 | 0,019 | 179,2 | 76,5 |
| basico | dos_etapas | evaluacion | 2 | 0,795 | 0,952 | 12,05 | 7,55 | 0,004 | 72,3 | 51,0 |
| basico | sin_barrera | evaluacion | 2 | 0,81 | 0,948 | 27,1 | 18,1 | 0,017 | 60,25 | 43,5 |
| rapido | sort | ajuste | 2 | 0,727 | 0,855 | 41,85 | 19,0 | 0,015 | 144,65 | 33,0 |
| rapido | dos_etapas | ajuste | 2 | 0,899 | 0,95 | 15,2 | 0,0 | 0,029 | 41,9 | 23,5 |
| rapido | sin_barrera | ajuste | 2 | 0,893 | 0,945 | 15,2 | 0,0 | 0,029 | 38,1 | 22,5 |
| rapido | sort | evaluacion | 1 | 0,798 | 0,753 | 22,8 | 22,8 | 0,014 | 60,9 | 26,0 |
| rapido | dos_etapas | evaluacion | 1 | 0,965 | 0,981 | 0,0 | 0,0 | 0,011 | 22,8 | 25,0 |
| rapido | sin_barrera | evaluacion | 1 | 0,969 | 0,982 | 60,9 | 30,5 | 0,017 | 45,7 | 23,0 |
| detallado | sort | ajuste | 2 | 0,719 | 0,903 | 30,3 | 22,75 | 0,021 | 143,9 | 35,5 |
| detallado | dos_etapas | ajuste | 2 | 0,889 | 0,947 | 7,6 | 3,8 | 0,012 | 49,25 | 26,0 |
| detallado | sin_barrera | ajuste | 2 | 0,885 | 0,947 | 11,4 | 3,8 | 0,013 | 49,25 | 25,0 |
| detallado | sort | evaluacion | 1 | 0,799 | 0,918 | 53,0 | 53,0 | 0,081 | 90,9 | 29,0 |
| detallado | dos_etapas | evaluacion | 1 | 0,977 | 0,994 | 0,0 | 0,0 | 0,008 | 15,2 | 25,0 |
| detallado | sin_barrera | evaluacion | 1 | 0,984 | 0,994 | 0,0 | 0,0 | 0,012 | 7,6 | 24,0 |

### Relleno de huecos de seguimiento, según su duración en segundos

| hueco s | casos | iou ok | iou p5 |
|---|---|---|---|
| 0,2 | 1028 | 1,0 | 0,949 |
| 0,4 | 2982 | 1,0 | 0,835 |
| 0,6 | 4870 | 0,998 | 0,673 |
| 0,8 | 6587 | 0,951 | 0,501 |
| 1,0 | 8172 | 0,768 | 0,334 |
| 1,5 | 11956 | 0,492 | 0,0 |

- mejor idf1 en ajuste: sin_barrera
- por defecto: dos_etapas
- memoria max mb: 376
- nota: Vídeo sintético con verdad conocida: compara configuraciones y comprueba el flujo. No mide la calidad en vídeo real de grada. YOLOX sobre figuras dibujadas es solo un dato: está entrenado con fotos.

## Propuestas de eventos

Propuestas automáticas frente a los eventos verdaderos. «Pistas perfectas» aísla el razonamiento; los detectores, lo que saldría sin corregir nada. El Rápido solo se mide con sus pesos descargados.

Medido el 2026-12-26, modo completo, 954,4 s.

| escenario | reparto | entrada | tolerancia s | s | precision | recall | f1 | duplicados | autor | error medio s | f1 reception | reception (acierto/propuesto/real) | f1 pass | pass (acierto/propuesto/real) | f1 loss | loss (acierto/propuesto/real) | f1 recovery | recovery (acierto/propuesto/real) | sin propuesta |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fijo | ajuste | pistas perfectas | 0,5 | 0,2 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| fijo | ajuste | pistas perfectas | 1,0 | 0,2 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| fijo | ajuste | detector básico | 0,5 | 20,9 | 0,833 | 0,385 | 0,526 | 0 | — | 0,178 | 0,706 | 6/6/11 | 0,421 | 4/6/13 | 0,0 | 0/0/1 | 0,0 | 0/0/1 | carry |
| fijo | ajuste | detector básico | 1,0 | 20,9 | 1,0 | 0,462 | 0,632 | 0 | — | 0,255 | 0,706 | 6/6/11 | 0,632 | 6/6/13 | 0,0 | 0/0/1 | 0,0 | 0/0/1 | carry |
| fijo | ajuste | detector rápido | 0,5 | 63,7 | 0,714 | 0,192 | 0,303 | 0 | — | 0,256 | 0,308 | 2/2/11 | 0,25 | 2/3/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| fijo | ajuste | detector rápido | 1,0 | 63,7 | 0,857 | 0,231 | 0,364 | 0 | — | 0,36 | 0,308 | 2/2/11 | 0,375 | 3/3/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | pistas perfectas | 0,5 | 0,2 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| paneo | ajuste | pistas perfectas | 1,0 | 0,2 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| paneo | ajuste | detector básico | 0,5 | 21,3 | 0,941 | 0,615 | 0,744 | 0 | — | 0,139 | 0,778 | 7/7/11 | 0,762 | 8/8/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | detector básico | 1,0 | 21,3 | 0,941 | 0,615 | 0,744 | 0 | — | 0,139 | 0,778 | 7/7/11 | 0,762 | 8/8/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | detector rápido | 0,5 | 63,4 | 0,765 | 0,5 | 0,605 | 0 | — | 0,125 | 0,667 | 6/7/11 | 0,667 | 7/8/13 | 0,0 | 0/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | detector rápido | 1,0 | 63,4 | 0,882 | 0,577 | 0,698 | 1 | — | 0,201 | 0,667 | 6/7/11 | 0,667 | 7/8/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| movil | ajuste | pistas perfectas | 0,5 | 0,2 | 0,65 | 0,812 | 0,722 | 0 | 1,0 | 0,081 | 0,909 | 5/5/6 | 0,8 | 6/7/8 | 0,4 | 1/4/1 | 0,4 | 1/4/1 | carry |
| movil | ajuste | pistas perfectas | 1,0 | 0,2 | 0,65 | 0,812 | 0,722 | 0 | 1,0 | 0,081 | 0,909 | 5/5/6 | 0,8 | 6/7/8 | 0,4 | 1/4/1 | 0,4 | 1/4/1 | carry |
| movil | ajuste | detector básico | 0,5 | 20,5 | 1,0 | 0,25 | 0,4 | 0 | — | 0,113 | 0,286 | 1/1/6 | 0,222 | 1/1/8 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| movil | ajuste | detector básico | 1,0 | 20,5 | 1,0 | 0,25 | 0,4 | 0 | — | 0,113 | 0,286 | 1/1/6 | 0,222 | 1/1/8 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| movil | ajuste | detector rápido | 0,5 | 64,3 | 0,429 | 0,188 | 0,261 | 0 | — | 0,106 | 0,25 | 1/2/6 | 0,364 | 2/3/8 | 0,0 | 0/1/1 | 0,0 | 0/1/1 | carry |
| movil | ajuste | detector rápido | 1,0 | 64,3 | 0,429 | 0,188 | 0,261 | 0 | — | 0,106 | 0,25 | 1/2/6 | 0,364 | 2/3/8 | 0,0 | 0/1/1 | 0,0 | 0/1/1 | carry |
| lejano | ajuste | pistas perfectas | 0,5 | 0,1 | 0,808 | 1,0 | 0,894 | 1 | 1,0 | 0,092 | 0,941 | 8/9/8 | 0,9 | 9/11/9 | 0,8 | 2/3/2 | 0,8 | 2/3/2 | carry, shot |
| lejano | ajuste | pistas perfectas | 1,0 | 0,1 | 0,808 | 1,0 | 0,894 | 1 | 1,0 | 0,092 | 0,941 | 8/9/8 | 0,9 | 9/11/9 | 0,8 | 2/3/2 | 0,8 | 2/3/2 | carry, shot |
| lejano | ajuste | detector básico | 0,5 | 15,2 | 0,714 | 0,238 | 0,357 | 0 | — | 0,112 | 0,4 | 2/2/8 | 0,333 | 2/3/9 | 0,0 | 0/1/2 | 0,667 | 1/1/2 | carry, shot |
| lejano | ajuste | detector básico | 1,0 | 15,2 | 0,857 | 0,286 | 0,429 | 0 | — | 0,193 | 0,4 | 2/2/8 | 0,5 | 3/3/9 | 0,0 | 0/1/2 | 0,667 | 1/1/2 | carry, shot |
| lejano | ajuste | detector rápido | 0,5 | 64,3 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/9 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry, shot |
| lejano | ajuste | detector rápido | 1,0 | 64,3 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/9 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry, shot |
| noche | ajuste | pistas perfectas | 0,5 | 0,1 | 0,895 | 1,0 | 0,944 | 0 | 1,0 | 0,091 | 1,0 | 8/8/8 | 1,0 | 9/9/9 | 0,0 | 0/1/0 | 0,0 | 0/1/0 | carry |
| noche | ajuste | pistas perfectas | 1,0 | 0,1 | 0,895 | 1,0 | 0,944 | 0 | 1,0 | 0,091 | 1,0 | 8/8/8 | 1,0 | 9/9/9 | 0,0 | 0/1/0 | 0,0 | 0/1/0 | carry |
| noche | ajuste | detector básico | 0,5 | 26,5 | 1,0 | 0,235 | 0,381 | 0 | — | 0,055 | 0,4 | 2/2/8 | 0,364 | 2/2/9 | — | 0/0/0 | — | 0/0/0 | carry |
| noche | ajuste | detector básico | 1,0 | 26,5 | 1,0 | 0,235 | 0,381 | 0 | — | 0,055 | 0,4 | 2/2/8 | 0,364 | 2/2/9 | — | 0/0/0 | — | 0/0/0 | carry |
| noche | ajuste | detector rápido | 0,5 | 68,6 | 0,667 | 0,235 | 0,348 | 0 | — | 0,14 | 0,364 | 2/3/8 | 0,333 | 2/3/9 | — | 0/0/0 | — | 0/0/0 | carry |
| noche | ajuste | detector rápido | 1,0 | 68,6 | 1,0 | 0,353 | 0,522 | 0 | — | 0,283 | 0,545 | 3/3/8 | 0,5 | 3/3/9 | — | 0/0/0 | — | 0/0/0 | carry |
| sin_balon | ajuste | pistas perfectas | 0,5 | 0,2 | 1,0 | 0,957 | 0,978 | 0 | 1,0 | 0,075 | 1,0 | 8/8/8 | 0,952 | 10/10/11 | 1,0 | 2/2/2 | 1,0 | 2/2/2 | carry |
| sin_balon | ajuste | pistas perfectas | 1,0 | 0,2 | 1,0 | 0,957 | 0,978 | 0 | 1,0 | 0,075 | 1,0 | 8/8/8 | 0,952 | 10/10/11 | 1,0 | 2/2/2 | 1,0 | 2/2/2 | carry |
| sin_balon | ajuste | detector básico | 0,5 | 22,4 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| sin_balon | ajuste | detector básico | 1,0 | 22,4 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| sin_balon | ajuste | detector rápido | 0,5 | 64,3 | 0,0 | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/1/8 | 0,0 | 0/1/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| sin_balon | ajuste | detector rápido | 1,0 | 64,3 | 0,5 | 0,043 | 0,08 | 0 | — | 0,58 | 0,0 | 0/1/8 | 0,167 | 1/1/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| reservado | evaluacion | pistas perfectas | 0,5 | 0,2 | 0,971 | 0,971 | 0,971 | 0 | 1,0 | 0,082 | 1,0 | 13/13/13 | 0,933 | 14/15/15 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado | evaluacion | pistas perfectas | 1,0 | 0,2 | 1,0 | 1,0 | 1,0 | 0 | 1,0 | 0,094 | 1,0 | 13/13/13 | 1,0 | 15/15/15 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado | evaluacion | detector básico | 0,5 | 31,2 | 0,607 | 0,5 | 0,548 | 0 | — | 0,077 | 0,636 | 7/9/13 | 0,538 | 7/11/15 | 0,571 | 2/4/3 | 0,286 | 1/4/3 | carry |
| reservado | evaluacion | detector básico | 1,0 | 31,2 | 0,679 | 0,559 | 0,613 | 0 | — | 0,154 | 0,727 | 8/9/13 | 0,538 | 7/11/15 | 0,571 | 2/4/3 | 0,571 | 2/4/3 | carry |
| reservado | evaluacion | detector rápido | 0,5 | 92,6 | 0,667 | 0,353 | 0,462 | 0 | — | 0,111 | 0,632 | 6/6/13 | 0,435 | 5/8/15 | 0,0 | 0/2/3 | 0,4 | 1/2/3 | carry |
| reservado | evaluacion | detector rápido | 1,0 | 92,6 | 0,778 | 0,412 | 0,538 | 1 | — | 0,178 | 0,632 | 6/6/13 | 0,609 | 7/8/15 | 0,0 | 0/2/3 | 0,4 | 1/2/3 | carry |
| reservado_fijo | evaluacion | pistas perfectas | 0,5 | 0,1 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,076 | 1,0 | 9/9/9 | 0,952 | 10/10/11 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado_fijo | evaluacion | pistas perfectas | 1,0 | 0,1 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,076 | 1,0 | 9/9/9 | 0,952 | 10/10/11 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado_fijo | evaluacion | detector básico | 0,5 | 19,4 | 0,455 | 0,192 | 0,27 | 0 | — | 0,048 | 0,308 | 2/4/9 | 0,375 | 3/5/11 | 0,0 | 0/1/3 | 0,0 | 0/1/3 | carry |
| reservado_fijo | evaluacion | detector básico | 1,0 | 19,4 | 0,636 | 0,269 | 0,378 | 0 | — | 0,214 | 0,462 | 3/4/9 | 0,5 | 4/5/11 | 0,0 | 0/1/3 | 0,0 | 0/1/3 | carry |
| reservado_fijo | evaluacion | detector rápido | 0,5 | 62,1 | 1,0 | 0,231 | 0,375 | 0 | — | 0,155 | 0,364 | 2/2/9 | 0,308 | 2/2/11 | 0,5 | 1/1/3 | 0,5 | 1/1/3 | carry |
| reservado_fijo | evaluacion | detector rápido | 1,0 | 62,1 | 1,0 | 0,231 | 0,375 | 0 | — | 0,155 | 0,364 | 2/2/9 | 0,308 | 2/2/11 | 0,5 | 1/1/3 | 0,5 | 1/1/3 | carry |


## Tiempo y recursos

Segundos de cálculo por minuto de vídeo de 1280×720 en este equipo, sin otra carga a propósito.

Medido el 2026-12-26, modo completo, 577,3 s.

| trabajo | s por minuto |
|---|---|
| importar (copia de reproducción, índice y miniaturas) | 17,4 |
| seguimiento · Básico (sin modelo) | 41,6 |
| seguimiento · Rápido | 123,2 |
| seguimiento · Detallado | 363,0 |
| disco derivado, MB por minuto | 14,1 |

- memoria max mb: 419
