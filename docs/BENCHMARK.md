# Benchmark

Generado con `make bench`. No lo edites a mano: se reescribe entero.

**Salvo los dos apartados «Vídeo real de grada», el material es sintético**, dibujado por la propia aplicación y con verdad conocida. Acredita sincronía, fórmulas, flujo y comparaciones entre configuraciones, no la calidad en un vídeo de grada.

`reparto` separa los escenarios con los que se ajustaron los umbrales de los reservados para evaluar.

Para medir un vídeo tuyo, ve a [«Mide tu propio vídeo»](#mide-tu-propio-vídeo).

Equipo: Linux x86_64, 4 núcleos, Python 3.13.18, cálculo en CPUExecutionProvider.

## Sincronía y cortes

Cada vídeo lleva el número de fotograma dibujado; se lee en la copia de reproducción y en cada clip exportado. Debe haber cero fotogramas cambiados.

Medido el 2026-12-26, modo completo, 99,3 s.

| variante | fotogramas | fotogramas mal en copia | clips | clips mal | deriva max ms | s por clip |
|---|---|---|---|---|---|---|
| 25 fps | 500 | 0 | 10 | 0 | 0,0 | 0,26 |
| 50 fps | 1000 | 0 | 10 | 0 | 0,0 | 0,31 |
| 29,97 fps | 599 | 0 | 10 | 0 | 0,0 | 0,26 |
| frecuencia variable | 483 | 0 | 10 | 0 | 0,0 | 0,27 |
| vertical con rotación 90° | 600 | 0 | 10 | 0 | 0,0 | 0,31 |
| rotación 180° | 600 | 0 | 10 | 0 | 0,0 | 0,26 |
| empieza en 1,48 s | 488 | 0 | 10 | 0 | 0,0 | 0,24 |
| sin audio | 500 | 0 | 10 | 0 | 0,0 | 0,22 |


## Posición en el campo

Error en metros de los pies proyectados al campo, según lo lejos que esté el instante del fotograma calibrado. Las referencias se marcan con la precisión de la simulación, no a mano.

Medido el 2026-12-26, modo completo, 205,9 s.

| escenario | reparto | referencias | cobertura | s | mediana ≤1 s | p95 ≤1 s | mediana 1–5 s | p95 1–5 s | mediana >5 s | p95 >5 s |
|---|---|---|---|---|---|---|---|---|---|---|
| fijo | ajuste | 15 | 1,0 | 0,0 | 0,08 | 0,32 | 0,08 | 0,33 | 0,09 | 0,32 |
| paneo | ajuste | 10 | 1,0 | 7,1 | 0,09 | 0,54 | 0,09 | 0,37 | 0,08 | 0,45 |
| movil | ajuste | 10 | 1,0 | 26,9 | 0,26 | 0,71 | 0,23 | 1,31 | 0,26 | 1,12 |
| lejano | ajuste | 33 | 1,0 | 0,0 | 0,15 | 0,27 | 0,15 | 0,27 | 0,17 | 0,28 |
| f7 | ajuste | 18 | 1,0 | 26,3 | 0,17 | 0,31 | 0,16 | 0,32 | 0,15 | 0,73 |
| reservado | evaluacion | 10 | 1,0 | 35,5 | 0,26 | 1,0 | 0,19 | 0,75 | 0,18 | 0,79 |

- unidad: metros

## Detección y seguimiento

Detección y seguimiento frente a la verdad de la simulación. IDF1 mide si cada persona conserva su identidad.

Medido el 2026-12-26, modo completo, 833,3 s.

| escenario | reparto | detector | seguimiento | prec personas | sens jugador | sens arbitro | error pie alturas | iou mediano | prec candidatos balon | sens candidatos balon | idf1 | tiempo bien seguido | saltos a otro min | saltos a rival min | en otra persona | cortes de pista min | pistas | equipo acierto | equipo sin asignar | prec arbitro | sens arbitro pista | prec balon | sens balon | balon inventado | s por minuto |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fijo | ajuste | basico | sort | 0,964 | 0,926 | 0,97 | 0,052 | 0,784 | 0,742 | 0,475 | 0,73 | 0,936 | 36,1 | 24,1 | 0,018 | 129,5 | 55 | 1,0 | 0,0 | 1,0 | 1,0 | 0,782 | 0,465 | 0,0 | 57,5 |
| fijo | ajuste | basico | dos_etapas | 0,964 | 0,926 | 0,97 | 0,052 | 0,784 | 0,742 | 0,475 | 0,803 | 0,945 | 15,1 | 0,0 | 0,015 | 72,3 | 45 | 1,0 | 0,002 | 1,0 | 1,0 | 0,782 | 0,465 | 0,0 | 58,3 |
| fijo | ajuste | basico | sin_barrera | 0,964 | 0,926 | 0,97 | 0,052 | 0,784 | 0,742 | 0,475 | 0,805 | 0,941 | 24,1 | 12,0 | 0,038 | 63,3 | 36 | 1,0 | 0,0 | 1,0 | 1,0 | 0,782 | 0,465 | 0,0 | 58,2 |
| paneo | ajuste | basico | sort | 0,946 | 0,898 | 0,965 | 0,045 | 0,784 | 0,85 | 0,735 | 0,431 | 0,771 | 33,1 | 24,1 | 0,027 | 189,8 | 74 | 1,0 | 0,015 | 1,0 | 1,0 | 0,923 | 0,78 | 0,0 | 56,0 |
| paneo | ajuste | basico | dos_etapas | 0,946 | 0,898 | 0,965 | 0,045 | 0,784 | 0,85 | 0,735 | 0,656 | 0,92 | 30,1 | 9,0 | 0,019 | 84,3 | 44 | 1,0 | 0,004 | 1,0 | 1,0 | 0,923 | 0,78 | 0,0 | 56,5 |
| paneo | ajuste | basico | sin_barrera | 0,946 | 0,898 | 0,965 | 0,045 | 0,784 | 0,85 | 0,735 | 0,655 | 0,916 | 30,1 | 9,0 | 0,047 | 63,3 | 40 | 1,0 | 0,03 | 1,0 | 1,0 | 0,923 | 0,78 | 0,0 | 56,4 |
| movil | ajuste | basico | sort | 0,948 | 0,942 | 0,894 | 0,052 | 0,782 | 0,753 | 0,471 | 0,379 | 0,793 | 39,1 | 36,1 | 0,027 | 361,1 | 136 | 0,999 | 0,007 | 1,0 | 1,0 | 0,876 | 0,594 | 0,105 | 63,9 |
| movil | ajuste | basico | dos_etapas | 0,948 | 0,942 | 0,894 | 0,052 | 0,782 | 0,753 | 0,471 | 0,764 | 0,95 | 6,0 | 6,0 | 0,002 | 75,2 | 53 | 1,0 | 0,009 | 1,0 | 1,0 | 0,876 | 0,594 | 0,105 | 65,1 |
| movil | ajuste | basico | sin_barrera | 0,948 | 0,942 | 0,894 | 0,052 | 0,782 | 0,753 | 0,471 | 0,825 | 0,948 | 18,1 | 18,1 | 0,008 | 54,2 | 40 | 1,0 | 0,0 | 1,0 | 1,0 | 0,876 | 0,594 | 0,105 | 65,3 |
| lejano | ajuste | basico | sort | 0,95 | 0,942 | 0,895 | 0,063 | 0,742 | 0,362 | 0,49 | 0,827 | 0,942 | 21,1 | 15,1 | 0,004 | 69,3 | 43 | 1,0 | 0,001 | 1,0 | 1,0 | 0,862 | 0,53 | 0,0 | 49,6 |
| lejano | ajuste | basico | dos_etapas | 0,95 | 0,942 | 0,895 | 0,063 | 0,742 | 0,362 | 0,49 | 0,858 | 0,947 | 9,0 | 0,0 | 0,007 | 39,2 | 38 | 1,0 | 0,001 | 1,0 | 1,0 | 0,862 | 0,53 | 0,0 | 51,0 |
| lejano | ajuste | basico | sin_barrera | 0,95 | 0,942 | 0,895 | 0,063 | 0,742 | 0,362 | 0,49 | 0,885 | 0,949 | 9,0 | 0,0 | 0,016 | 18,1 | 29 | 1,0 | 0,0 | 1,0 | 1,0 | 0,862 | 0,53 | 0,0 | 50,9 |
| cortes | ajuste | basico | sort | 0,958 | 0,925 | 0,92 | 0,046 | 0,775 | 0,634 | 0,533 | 0,33 | 0,881 | 9,0 | 3,0 | 0,006 | 88,7 | 92 | 1,0 | 0,0 | 1,0 | 1,0 | 0,901 | 0,559 | 0,092 | 44,8 |
| cortes | ajuste | basico | dos_etapas | 0,958 | 0,925 | 0,92 | 0,046 | 0,775 | 0,634 | 0,533 | 0,348 | 0,937 | 4,5 | 4,5 | 0,002 | 72,1 | 86 | 1,0 | 0,002 | 1,0 | 1,0 | 0,901 | 0,559 | 0,092 | 45,3 |
| cortes | ajuste | basico | sin_barrera | 0,958 | 0,925 | 0,92 | 0,046 | 0,775 | 0,634 | 0,533 | 0,356 | 0,937 | 9,0 | 3,0 | 0,011 | 67,6 | 79 | 1,0 | 0,0 | 1,0 | 1,0 | 0,901 | 0,559 | 0,092 | 45,4 |
| colores | ajuste | basico | sort | 0,942 | 0,915 | 0,97 | 0,045 | 0,781 | 0,981 | 0,77 | 0,396 | 0,89 | 45,2 | 45,2 | 0,017 | 192,8 | 79 | 1,0 | 0,011 | 1,0 | 1,0 | 0,923 | 0,895 | 0,0 | 70,4 |
| colores | ajuste | basico | dos_etapas | 0,942 | 0,915 | 0,97 | 0,045 | 0,781 | 0,981 | 0,77 | 0,765 | 0,939 | 45,2 | 45,2 | 0,016 | 63,3 | 42 | 1,0 | 0,0 | 1,0 | 1,0 | 0,923 | 0,895 | 0,0 | 71,0 |
| colores | ajuste | basico | sin_barrera | 0,942 | 0,915 | 0,97 | 0,045 | 0,781 | 0,981 | 0,77 | 0,725 | 0,937 | 45,2 | 45,2 | 0,03 | 63,3 | 43 | 1,0 | 0,008 | 1,0 | 1,0 | 0,923 | 0,895 | 0,0 | 70,8 |
| noche | ajuste | basico | sort | 0,956 | 0,915 | 0,338 | 0,036 | 0,733 | 0,211 | 0,718 | 0,485 | 0,755 | 63,3 | 45,2 | 0,037 | 162,7 | 63 | 1,0 | 0,024 | 0,982 | 1,0 | 0,63 | 0,616 | 0,11 | 129,5 |
| noche | ajuste | basico | dos_etapas | 0,956 | 0,915 | 0,338 | 0,036 | 0,733 | 0,211 | 0,718 | 0,809 | 0,898 | 21,1 | 18,1 | 0,017 | 48,2 | 34 | 1,0 | 0,0 | 1,0 | 1,0 | 0,63 | 0,616 | 0,11 | 130,2 |
| noche | ajuste | basico | sin_barrera | 0,956 | 0,915 | 0,338 | 0,036 | 0,733 | 0,211 | 0,718 | 0,794 | 0,899 | 27,1 | 18,1 | 0,024 | 48,2 | 34 | 1,0 | 0,0 | 1,0 | 1,0 | 0,63 | 0,616 | 0,11 | 130,2 |
| sin_balon | ajuste | basico | sort | 0,965 | 0,92 | 0,879 | 0,044 | 0,791 | 0,0 | — | 0,384 | 0,792 | 78,3 | 72,3 | 0,063 | 216,9 | 78 | 1,0 | 0,021 | 1,0 | 1,0 | — | — | — | 66,4 |
| sin_balon | ajuste | basico | dos_etapas | 0,965 | 0,92 | 0,879 | 0,044 | 0,791 | 0,0 | — | 0,672 | 0,95 | 21,1 | 15,1 | 0,01 | 84,3 | 44 | 1,0 | 0,003 | 1,0 | 1,0 | — | — | — | 67,1 |
| sin_balon | ajuste | basico | sin_barrera | 0,965 | 0,92 | 0,879 | 0,044 | 0,791 | 0,0 | — | 0,666 | 0,944 | 30,1 | 24,1 | 0,028 | 84,3 | 40 | 1,0 | 0,0 | 1,0 | 1,0 | — | — | — | 66,9 |
| reservado | evaluacion | basico | sort | 0,95 | 0,921 | 0,9 | 0,048 | 0,775 | 0,696 | 0,515 | 0,41 | 0,799 | 63,3 | 51,2 | 0,031 | 277,1 | 100 | 1,0 | 0,05 | 1,0 | 1,0 | 0,949 | 0,555 | 0,0 | 64,3 |
| reservado | evaluacion | basico | dos_etapas | 0,95 | 0,921 | 0,9 | 0,048 | 0,775 | 0,696 | 0,515 | 0,752 | 0,94 | 0,0 | 0,0 | 0,002 | 66,3 | 51 | 1,0 | 0,006 | 1,0 | 1,0 | 0,949 | 0,555 | 0,0 | 65,5 |
| reservado | evaluacion | basico | sin_barrera | 0,95 | 0,921 | 0,9 | 0,048 | 0,775 | 0,696 | 0,515 | 0,772 | 0,934 | 21,1 | 12,0 | 0,021 | 63,3 | 44 | 1,0 | 0,0 | 1,0 | 0,989 | 0,949 | 0,555 | 0,0 | 65,2 |
| reservado_fijo | evaluacion | basico | sort | 0,926 | 0,948 | 0,945 | 0,052 | 0,776 | 0,626 | 0,51 | 0,729 | 0,958 | 30,1 | 18,1 | 0,042 | 96,4 | 49 | 1,0 | 0,0 | 1,0 | 1,0 | 0,833 | 0,525 | 0,0 | 62,7 |
| reservado_fijo | evaluacion | basico | dos_etapas | 0,926 | 0,948 | 0,945 | 0,052 | 0,776 | 0,626 | 0,51 | 0,823 | 0,963 | 21,1 | 9,0 | 0,008 | 75,3 | 47 | 0,999 | 0,003 | 1,0 | 0,979 | 0,833 | 0,525 | 0,0 | 63,5 |
| reservado_fijo | evaluacion | basico | sin_barrera | 0,926 | 0,948 | 0,945 | 0,052 | 0,776 | 0,626 | 0,51 | 0,843 | 0,961 | 39,2 | 21,1 | 0,01 | 57,2 | 38 | 1,0 | 0,0 | 1,0 | 1,0 | 0,833 | 0,525 | 0,0 | 63,2 |
| f7 | ajuste | basico | sort | 0,922 | 0,869 | 0,874 | 0,043 | 0,772 | 0,684 | 0,333 | 0,452 | 0,821 | 36,1 | 33,1 | 0,084 | 144,6 | 60 | 1,0 | 0,038 | 1,0 | 1,0 | 0,793 | 0,417 | 0,098 | 70,7 |
| f7 | ajuste | basico | dos_etapas | 0,922 | 0,869 | 0,874 | 0,043 | 0,772 | 0,684 | 0,333 | 0,61 | 0,885 | 9,0 | 0,0 | 0,008 | 93,4 | 51 | 1,0 | 0,005 | 1,0 | 0,973 | 0,793 | 0,417 | 0,098 | 71,6 |
| f7 | ajuste | basico | sin_barrera | 0,922 | 0,869 | 0,874 | 0,043 | 0,772 | 0,684 | 0,333 | 0,643 | 0,883 | 18,1 | 12,0 | 0,045 | 72,3 | 40 | 1,0 | 0,0 | 1,0 | 1,0 | 0,793 | 0,417 | 0,098 | 71,5 |
| paneo | ajuste | rapido | sort | 0,987 | 0,976 | 0,938 | 0,057 | 0,801 | 0,933 | 0,875 | 0,603 | 0,794 | 60,9 | 22,8 | 0,025 | 182,7 | 32 | 1,0 | 0,0 | 1,0 | 1,0 | 0,983 | 0,922 | 0,0 | 365,4 |
| paneo | ajuste | rapido | dos_etapas | 0,987 | 0,976 | 0,938 | 0,057 | 0,801 | 0,933 | 0,875 | 0,91 | 0,982 | 15,2 | 0,0 | 0,036 | 38,1 | 19 | 1,0 | 0,0 | 1,0 | 1,0 | 0,983 | 0,922 | 0,0 | 365,7 |
| paneo | ajuste | rapido | sin_barrera | 0,987 | 0,976 | 0,938 | 0,057 | 0,801 | 0,933 | 0,875 | 0,903 | 0,979 | 15,2 | 0,0 | 0,04 | 38,1 | 19 | 1,0 | 0,0 | 1,0 | 1,0 | 0,983 | 0,922 | 0,0 | 365,8 |
| lejano | ajuste | rapido | sort | 0,946 | 0,91 | 0,859 | 0,081 | 0,726 | 0,037 | 0,031 | 0,851 | 0,915 | 22,8 | 15,2 | 0,005 | 106,6 | 34 | 1,0 | 0,002 | 1,0 | 1,0 | 0,0 | 0,0 | 0,0 | 427,1 |
| lejano | ajuste | rapido | dos_etapas | 0,946 | 0,91 | 0,859 | 0,081 | 0,726 | 0,037 | 0,031 | 0,897 | 0,915 | 22,8 | 0,0 | 0,031 | 30,5 | 26 | 1,0 | 0,0 | 1,0 | 1,0 | 0,0 | 0,0 | 0,0 | 427,9 |
| lejano | ajuste | rapido | sin_barrera | 0,946 | 0,91 | 0,859 | 0,081 | 0,726 | 0,037 | 0,031 | 0,868 | 0,912 | 30,5 | 0,0 | 0,041 | 53,3 | 26 | 1,0 | 0,0 | 1,0 | 1,0 | 0,0 | 0,0 | 0,0 | 428,1 |
| reservado | evaluacion | rapido | sort | 0,983 | 0,972 | 0,938 | 0,061 | 0,803 | 0,725 | 0,781 | 0,798 | 0,753 | 22,8 | 22,8 | 0,014 | 60,9 | 26 | 1,0 | 0,0 | 1,0 | 1,0 | 1,0 | 1,0 | 0,0 | 495,6 |
| reservado | evaluacion | rapido | dos_etapas | 0,983 | 0,972 | 0,938 | 0,061 | 0,803 | 0,725 | 0,781 | 0,965 | 0,981 | 0,0 | 0,0 | 0,011 | 22,8 | 25 | 1,0 | 0,004 | 1,0 | 1,0 | 1,0 | 1,0 | 0,0 | 496,4 |
| reservado | evaluacion | rapido | sin_barrera | 0,983 | 0,972 | 0,938 | 0,061 | 0,803 | 0,725 | 0,781 | 0,969 | 0,982 | 60,9 | 30,5 | 0,017 | 45,7 | 23 | 1,0 | 0,0 | 1,0 | 1,0 | 1,0 | 1,0 | 0,0 | 496,4 |
| paneo | ajuste | detallado | sort | 0,988 | 0,979 | 0,963 | 0,056 | 0,801 | 1,0 | 0,738 | 0,634 | 0,895 | 53,0 | 37,9 | 0,04 | 174,2 | 33 | 1,0 | 0,0 | 1,0 | 1,0 | 0,963 | 0,963 | 0,0 | 975,0 |
| paneo | ajuste | detallado | dos_etapas | 0,988 | 0,979 | 0,963 | 0,056 | 0,801 | 1,0 | 0,738 | 0,922 | 0,985 | 7,6 | 7,6 | 0,011 | 37,9 | 20 | 1,0 | 0,0 | 1,0 | 1,0 | 0,963 | 0,963 | 0,0 | 975,4 |
| paneo | ajuste | detallado | sin_barrera | 0,988 | 0,979 | 0,963 | 0,056 | 0,801 | 1,0 | 0,738 | 0,915 | 0,99 | 7,6 | 7,6 | 0,013 | 37,9 | 20 | 1,0 | 0,0 | 1,0 | 1,0 | 0,963 | 0,963 | 0,0 | 975,5 |
| lejano | ajuste | detallado | sort | 0,947 | 0,886 | 0,875 | 0,079 | 0,721 | 0,0 | 0,0 | 0,804 | 0,912 | 7,6 | 7,6 | 0,001 | 113,6 | 38 | 1,0 | 0,0 | 1,0 | 1,0 | — | 0,0 | — | 1299,9 |
| lejano | ajuste | detallado | dos_etapas | 0,947 | 0,886 | 0,875 | 0,079 | 0,721 | 0,0 | 0,0 | 0,878 | 0,909 | 0,0 | 0,0 | 0,001 | 45,5 | 33 | 1,0 | 0,001 | 1,0 | 0,988 | — | 0,0 | — | 1301,0 |
| lejano | ajuste | detallado | sin_barrera | 0,947 | 0,886 | 0,875 | 0,079 | 0,721 | 0,0 | 0,0 | 0,855 | 0,904 | 15,2 | 7,6 | 0,026 | 60,6 | 29 | 1,0 | 0,0 | 1,0 | 0,961 | — | 0,0 | — | 1300,5 |
| reservado | evaluacion | detallado | sort | 0,986 | 0,983 | 0,963 | 0,057 | 0,797 | 1,0 | 0,562 | 0,799 | 0,918 | 53,0 | 53,0 | 0,081 | 90,9 | 29 | 1,0 | 0,0 | 1,0 | 1,0 | 1,0 | 0,65 | 0,0 | 570,3 |
| reservado | evaluacion | detallado | dos_etapas | 0,986 | 0,983 | 0,963 | 0,057 | 0,797 | 1,0 | 0,562 | 0,977 | 0,994 | 0,0 | 0,0 | 0,008 | 15,2 | 25 | 0,999 | 0,0 | 1,0 | 1,0 | 1,0 | 0,65 | 0,0 | 570,7 |
| reservado | evaluacion | detallado | sin_barrera | 0,986 | 0,983 | 0,963 | 0,057 | 0,797 | 1,0 | 0,562 | 0,984 | 0,994 | 0,0 | 0,0 | 0,012 | 7,6 | 24 | 0,999 | 0,0 | 1,0 | 1,0 | 1,0 | 0,65 | 0,0 | 570,6 |

### Resumen: media de los escenarios por configuración

| detector | seguimiento | reparto | escenarios | idf1 | tiempo bien seguido | saltos a otro min | saltos a rival min | en otra persona | cortes de pista min | pistas |
|---|---|---|---|---|---|---|---|---|---|---|
| basico | sort | ajuste | 9 | 0,49 | 0,842 | 40,144 | 33,133 | 0,031 | 172,822 | 75,556 |
| basico | dos_etapas | ajuste | 9 | 0,698 | 0,93 | 17,9 | 10,878 | 0,011 | 70,256 | 48,556 |
| basico | sin_barrera | ajuste | 9 | 0,706 | 0,928 | 23,422 | 15,722 | 0,027 | 59,4 | 42,333 |
| basico | sort | evaluacion | 2 | 0,57 | 0,879 | 46,7 | 34,65 | 0,037 | 186,75 | 74,5 |
| basico | dos_etapas | evaluacion | 2 | 0,787 | 0,952 | 10,55 | 4,5 | 0,005 | 70,8 | 49,0 |
| basico | sin_barrera | evaluacion | 2 | 0,807 | 0,948 | 30,15 | 16,55 | 0,015 | 60,25 | 41,0 |
| rapido | sort | ajuste | 2 | 0,727 | 0,855 | 41,85 | 19,0 | 0,015 | 144,65 | 33,0 |
| rapido | dos_etapas | ajuste | 2 | 0,903 | 0,949 | 19,0 | 0,0 | 0,034 | 34,3 | 22,5 |
| rapido | sin_barrera | ajuste | 2 | 0,885 | 0,946 | 22,85 | 0,0 | 0,041 | 45,7 | 22,5 |
| rapido | sort | evaluacion | 1 | 0,798 | 0,753 | 22,8 | 22,8 | 0,014 | 60,9 | 26,0 |
| rapido | dos_etapas | evaluacion | 1 | 0,965 | 0,981 | 0,0 | 0,0 | 0,011 | 22,8 | 25,0 |
| rapido | sin_barrera | evaluacion | 1 | 0,969 | 0,982 | 60,9 | 30,5 | 0,017 | 45,7 | 23,0 |
| detallado | sort | ajuste | 2 | 0,719 | 0,903 | 30,3 | 22,75 | 0,021 | 143,9 | 35,5 |
| detallado | dos_etapas | ajuste | 2 | 0,9 | 0,947 | 3,8 | 3,8 | 0,006 | 41,7 | 26,5 |
| detallado | sin_barrera | ajuste | 2 | 0,885 | 0,947 | 11,4 | 7,6 | 0,019 | 49,25 | 24,5 |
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
- memoria max mb: 396
- nota: Vídeo sintético con verdad conocida: compara configuraciones y comprueba el flujo. No mide la calidad en vídeo real de grada. YOLOX sobre figuras dibujadas es solo un dato: está entrenado con fotos.

## Propuestas de eventos

Propuestas automáticas frente a los eventos verdaderos. «Pistas perfectas» aísla el razonamiento; los detectores, lo que saldría sin corregir nada. El Rápido solo se mide con sus pesos descargados.

Medido el 2026-12-26, modo completo, 866,8 s.

| escenario | reparto | entrada | tolerancia s | s | precision | recall | f1 | duplicados | autor | error medio s | f1 reception | reception (acierto/propuesto/real) | f1 pass | pass (acierto/propuesto/real) | f1 loss | loss (acierto/propuesto/real) | f1 recovery | recovery (acierto/propuesto/real) | sin propuesta |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fijo | ajuste | pistas perfectas | 0,5 | 0,2 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| fijo | ajuste | pistas perfectas | 1,0 | 0,2 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| fijo | ajuste | detector básico | 0,5 | 16,1 | 0,8 | 0,462 | 0,585 | 0 | — | 0,245 | 0,706 | 6/6/11 | 0,5 | 5/7/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| fijo | ajuste | detector básico | 1,0 | 16,1 | 0,933 | 0,538 | 0,683 | 0 | — | 0,301 | 0,706 | 6/6/11 | 0,7 | 7/7/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| fijo | ajuste | detector rápido | 0,5 | 60,8 | 0,833 | 0,192 | 0,312 | 0 | — | 0,152 | 0,429 | 3/3/11 | 0,25 | 2/3/13 | 0,0 | 0/0/1 | 0,0 | 0/0/1 | carry |
| fijo | ajuste | detector rápido | 1,0 | 60,8 | 1,0 | 0,231 | 0,375 | 0 | — | 0,273 | 0,429 | 3/3/11 | 0,375 | 3/3/13 | 0,0 | 0/0/1 | 0,0 | 0/0/1 | carry |
| paneo | ajuste | pistas perfectas | 0,5 | 0,1 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| paneo | ajuste | pistas perfectas | 1,0 | 0,1 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,078 | 1,0 | 11/11/11 | 0,96 | 12/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| paneo | ajuste | detector básico | 0,5 | 20,8 | 0,81 | 0,654 | 0,723 | 1 | — | 0,141 | 0,7 | 7/9/11 | 0,783 | 9/10/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | detector básico | 1,0 | 20,8 | 0,857 | 0,692 | 0,766 | 1 | — | 0,183 | 0,8 | 8/9/11 | 0,783 | 9/10/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | detector rápido | 0,5 | 52,7 | 0,88 | 0,846 | 0,863 | 1 | — | 0,125 | 0,909 | 10/11/11 | 0,88 | 11/12/13 | 1,0 | 1/1/1 | 0,0 | 0/1/1 | carry |
| paneo | ajuste | detector rápido | 1,0 | 52,7 | 0,92 | 0,885 | 0,902 | 1 | — | 0,146 | 0,909 | 10/11/11 | 0,88 | 11/12/13 | 1,0 | 1/1/1 | 1,0 | 1/1/1 | carry |
| movil | ajuste | pistas perfectas | 0,5 | 0,2 | 0,591 | 0,812 | 0,684 | 1 | 1,0 | 0,081 | 0,833 | 5/6/6 | 0,75 | 6/8/8 | 0,4 | 1/4/1 | 0,4 | 1/4/1 | carry |
| movil | ajuste | pistas perfectas | 1,0 | 0,2 | 0,591 | 0,812 | 0,684 | 1 | 1,0 | 0,081 | 0,833 | 5/6/6 | 0,75 | 6/8/8 | 0,4 | 1/4/1 | 0,4 | 1/4/1 | carry |
| movil | ajuste | detector básico | 0,5 | 17,5 | 0,556 | 0,312 | 0,4 | 1 | — | 0,153 | 0,25 | 1/2/6 | 0,364 | 2/3/8 | 0,667 | 1/2/1 | 0,667 | 1/2/1 | carry |
| movil | ajuste | detector básico | 1,0 | 17,5 | 0,556 | 0,312 | 0,4 | 1 | — | 0,153 | 0,25 | 1/2/6 | 0,364 | 2/3/8 | 0,667 | 1/2/1 | 0,667 | 1/2/1 | carry |
| movil | ajuste | detector rápido | 0,5 | 36,6 | 0,75 | 0,375 | 0,5 | 1 | — | 0,11 | 0,6 | 3/4/6 | 0,5 | 3/4/8 | 0,0 | 0/0/1 | 0,0 | 0/0/1 | carry |
| movil | ajuste | detector rápido | 1,0 | 36,6 | 0,75 | 0,375 | 0,5 | 1 | — | 0,11 | 0,6 | 3/4/6 | 0,5 | 3/4/8 | 0,0 | 0/0/1 | 0,0 | 0/0/1 | carry |
| lejano | ajuste | pistas perfectas | 0,5 | 0,1 | 0,808 | 1,0 | 0,894 | 1 | 1,0 | 0,092 | 0,941 | 8/9/8 | 0,9 | 9/11/9 | 0,8 | 2/3/2 | 0,8 | 2/3/2 | carry, shot |
| lejano | ajuste | pistas perfectas | 1,0 | 0,1 | 0,808 | 1,0 | 0,894 | 1 | 1,0 | 0,092 | 0,941 | 8/9/8 | 0,9 | 9/11/9 | 0,8 | 2/3/2 | 0,8 | 2/3/2 | carry, shot |
| lejano | ajuste | detector básico | 0,5 | 12,7 | 0,778 | 0,333 | 0,467 | 0 | — | 0,189 | 0,364 | 2/3/8 | 0,462 | 3/4/9 | 0,667 | 1/1/2 | 0,667 | 1/1/2 | carry, shot |
| lejano | ajuste | detector básico | 1,0 | 12,7 | 1,0 | 0,429 | 0,6 | 0 | — | 0,276 | 0,545 | 3/3/8 | 0,615 | 4/4/9 | 0,667 | 1/1/2 | 0,667 | 1/1/2 | carry, shot |
| lejano | ajuste | detector rápido | 0,5 | 76,5 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/9 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry, shot |
| lejano | ajuste | detector rápido | 1,0 | 76,5 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/9 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry, shot |
| noche | ajuste | pistas perfectas | 0,5 | 0,1 | 0,895 | 1,0 | 0,944 | 0 | 1,0 | 0,091 | 1,0 | 8/8/8 | 1,0 | 9/9/9 | 0,0 | 0/1/0 | 0,0 | 0/1/0 | carry |
| noche | ajuste | pistas perfectas | 1,0 | 0,1 | 0,895 | 1,0 | 0,944 | 0 | 1,0 | 0,091 | 1,0 | 8/8/8 | 1,0 | 9/9/9 | 0,0 | 0/1/0 | 0,0 | 0/1/0 | carry |
| noche | ajuste | detector básico | 0,5 | 23,2 | 0,9 | 0,529 | 0,667 | 0 | — | 0,142 | 0,769 | 5/5/8 | 0,571 | 4/5/9 | — | 0/0/0 | — | 0/0/0 | carry |
| noche | ajuste | detector básico | 1,0 | 23,2 | 1,0 | 0,588 | 0,741 | 0 | — | 0,184 | 0,769 | 5/5/8 | 0,714 | 5/5/9 | — | 0/0/0 | — | 0/0/0 | carry |
| noche | ajuste | detector rápido | 0,5 | 36,1 | 0,667 | 0,235 | 0,348 | 0 | — | 0,14 | 0,364 | 2/3/8 | 0,333 | 2/3/9 | — | 0/0/0 | — | 0/0/0 | carry |
| noche | ajuste | detector rápido | 1,0 | 36,1 | 1,0 | 0,353 | 0,522 | 0 | — | 0,283 | 0,545 | 3/3/8 | 0,5 | 3/3/9 | — | 0/0/0 | — | 0/0/0 | carry |
| sin_balon | ajuste | pistas perfectas | 0,5 | 0,1 | 1,0 | 0,957 | 0,978 | 0 | 1,0 | 0,075 | 1,0 | 8/8/8 | 0,952 | 10/10/11 | 1,0 | 2/2/2 | 1,0 | 2/2/2 | carry |
| sin_balon | ajuste | pistas perfectas | 1,0 | 0,1 | 1,0 | 0,957 | 0,978 | 0 | 1,0 | 0,075 | 1,0 | 8/8/8 | 0,952 | 10/10/11 | 1,0 | 2/2/2 | 1,0 | 2/2/2 | carry |
| sin_balon | ajuste | detector básico | 0,5 | 16,9 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| sin_balon | ajuste | detector básico | 1,0 | 16,9 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| sin_balon | ajuste | detector rápido | 0,5 | 65,1 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| sin_balon | ajuste | detector rápido | 1,0 | 65,1 | — | 0,0 | 0,0 | 0 | — | — | 0,0 | 0/0/8 | 0,0 | 0/0/11 | 0,0 | 0/0/2 | 0,0 | 0/0/2 | carry |
| reservado | evaluacion | pistas perfectas | 0,5 | 0,2 | 0,971 | 0,971 | 0,971 | 0 | 1,0 | 0,082 | 1,0 | 13/13/13 | 0,933 | 14/15/15 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado | evaluacion | pistas perfectas | 1,0 | 0,2 | 1,0 | 1,0 | 1,0 | 0 | 1,0 | 0,094 | 1,0 | 13/13/13 | 1,0 | 15/15/15 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado | evaluacion | detector básico | 0,5 | 25,2 | 0,737 | 0,412 | 0,528 | 0 | — | 0,078 | 0,632 | 6/6/13 | 0,545 | 6/7/15 | 0,333 | 1/3/3 | 0,333 | 1/3/3 | carry |
| reservado | evaluacion | detector básico | 1,0 | 25,2 | 0,737 | 0,412 | 0,528 | 0 | — | 0,078 | 0,632 | 6/6/13 | 0,545 | 6/7/15 | 0,333 | 1/3/3 | 0,333 | 1/3/3 | carry |
| reservado | evaluacion | detector rápido | 0,5 | 72,0 | 0,688 | 0,324 | 0,44 | 0 | — | 0,099 | 0,556 | 5/5/13 | 0,455 | 5/7/15 | 0,0 | 0/2/3 | 0,4 | 1/2/3 | carry |
| reservado | evaluacion | detector rápido | 1,0 | 72,0 | 0,812 | 0,382 | 0,52 | 0 | — | 0,173 | 0,556 | 5/5/13 | 0,636 | 7/7/15 | 0,0 | 0/2/3 | 0,4 | 1/2/3 | carry |
| reservado_fijo | evaluacion | pistas perfectas | 0,5 | 0,1 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,076 | 1,0 | 9/9/9 | 0,952 | 10/10/11 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado_fijo | evaluacion | pistas perfectas | 1,0 | 0,1 | 1,0 | 0,962 | 0,98 | 0 | 1,0 | 0,076 | 1,0 | 9/9/9 | 0,952 | 10/10/11 | 1,0 | 3/3/3 | 1,0 | 3/3/3 | carry |
| reservado_fijo | evaluacion | detector básico | 0,5 | 17,1 | 0,5 | 0,269 | 0,35 | 0 | — | 0,091 | 0,462 | 3/4/9 | 0,471 | 4/6/11 | 0,0 | 0/2/3 | 0,0 | 0/2/3 | carry |
| reservado_fijo | evaluacion | detector básico | 1,0 | 17,1 | 0,643 | 0,346 | 0,45 | 0 | — | 0,211 | 0,615 | 4/4/9 | 0,588 | 5/6/11 | 0,0 | 0/2/3 | 0,0 | 0/2/3 | carry |
| reservado_fijo | evaluacion | detector rápido | 0,5 | 50,9 | 0,875 | 0,269 | 0,412 | 0 | — | 0,164 | 0,5 | 3/3/9 | 0,286 | 2/3/11 | 0,5 | 1/1/3 | 0,5 | 1/1/3 | carry |
| reservado_fijo | evaluacion | detector rápido | 1,0 | 50,9 | 1,0 | 0,308 | 0,471 | 0 | — | 0,241 | 0,5 | 3/3/9 | 0,429 | 3/3/11 | 0,5 | 1/1/3 | 0,5 | 1/1/3 | carry |


## Tiempo y recursos

Segundos de cálculo por minuto de vídeo de 1280×720 en este equipo, sin otra carga a propósito.

Medido el 2026-12-26, modo completo, 306,4 s.

| trabajo | s por minuto |
|---|---|
| importar (copia de reproducción, índice y miniaturas) | 15,5 |
| seguimiento · Básico (sin modelo) | 26,6 |
| seguimiento · Rápido | 84,2 |
| seguimiento · Detallado | 180,1 |
| disco derivado, MB por minuto | 14,0 |

- memoria max mb: 426

## Vídeo real de grada: detección

Fotogramas de partidos reales grabados desde la grada. Origen, licencia y quién los anotó: `docs/MODELOS.md`. «Otras cajas» son sobre todo banquillo y público junto al campo, que no llegan a los datos porque nadie los asigna.

Medido el 2026-12-26, modo completo, 256,2 s.

| video | cámara | reparto | perfil | fotogramas | personas del partido | vistas | % vistas | otras cajas por fotograma | balón visto | balones falsos por fotograma |
|---|---|---|---|---|---|---|---|---|---|---|
| bravo | grada baja, a ras de banda | ajuste | basico | 20 | 345 | 206 | 59,7 | 3,6 | 8/19 | 0,7 |
| bravo | grada baja, a ras de banda | ajuste | rapido | 20 | 345 | 338 | 98,0 | 2,8 | 13/19 | 1,4 |
| bravo | grada baja, a ras de banda | ajuste | detallado | 20 | 345 | 340 | 98,6 | 2,5 | 12/19 | 0,6 |
| linz | grada alta, campo casi entero | ajuste | basico | 20 | 315 | 222 | 70,5 | 2,1 | 5/19 | 0,5 |
| linz | grada alta, campo casi entero | ajuste | rapido | 20 | 315 | 307 | 97,5 | 11,8 | 9/19 | 0,2 |
| linz | grada alta, campo casi entero | ajuste | detallado | 20 | 315 | 310 | 98,4 | 11,1 | 9/19 | 0,2 |
| ljutomer | a ras de suelo, en una esquina y con valla delante | ajuste | basico | 20 | 322 | 29 | 9,0 | 8,2 | 2/20 | 4,3 |
| ljutomer | a ras de suelo, en una esquina y con valla delante | ajuste | rapido | 20 | 322 | 307 | 95,3 | 3,4 | 8/20 | 1,3 |
| ljutomer | a ras de suelo, en una esquina y con valla delante | ajuste | detallado | 20 | 322 | 308 | 95,7 | 2,8 | 8/20 | 0,5 |
| radomlje | grada media, hierba artificial | ajuste | basico | 20 | 277 | 6 | 2,2 | 11,4 | 1/17 | 4,5 |
| radomlje | grada media, hierba artificial | ajuste | rapido | 20 | 277 | 251 | 90,6 | 6,3 | 4/17 | 0,2 |
| radomlje | grada media, hierba artificial | ajuste | detallado | 20 | 277 | 256 | 92,4 | 5,6 | 5/17 | 0,2 |


## Vídeo real de grada: jugadas propuestas

Los minutos anotados de cada vídeo real, analizados por la misma vía que en la aplicación y sin corregir nada. «Otro tramo» son minutos que no se usaron para ajustar, pero de un partido con el que sí se ajustó: valen menos que un partido nuevo. Un perfil que falte en un vídeo no se midió ahí. Tolerancia de 1 s y mismo equipo. Son pocas jugadas: sirven para comparar y para saber qué esperar, no como porcentaje exacto.

Medido el 2026-12-26, modo completo, 7000,3 s.

| video | tramo | cámara | reparto | perfil | todas (acierto/propuesto/real) | precision | recall | f1 | reception (acierto/propuesto/real) | pass (acierto/propuesto/real) | loss (acierto/propuesto/real) | recovery (acierto/propuesto/real) | min de cálculo por minuto |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| bravo | 0:00–2:00 | grada baja, a ras de banda | ajuste | basico | 21/30/60 | 0,7 | 0,35 | 0,467 | 10/13/27 | 11/13/27 | 0/2/3 | 0/2/3 | 0,8 |
| bravo | 0:00–2:00 | grada baja, a ras de banda | ajuste | rapido | 41/56/60 | 0,732 | 0,683 | 0,707 | 19/23/27 | 18/23/27 | 2/5/3 | 2/5/3 | 3,4 |
| bravo | 2:00–3:00 | grada baja, a ras de banda | otro tramo | basico | 3/6/26 | 0,5 | 0,115 | 0,188 | 1/2/9 | 2/2/9 | 0/1/4 | 0/1/4 | 0,7 |
| bravo | 2:00–3:00 | grada baja, a ras de banda | otro tramo | rapido | 6/16/26 | 0,375 | 0,231 | 0,286 | 3/5/9 | 2/5/9 | 1/3/4 | 0/3/4 | 3,3 |
| linz | 0:00–2:00 | grada alta, campo casi entero | ajuste | basico | 0/0/36 | — | 0,0 | 0,0 | 0/0/15 | 0/0/15 | 0/0/3 | 0/0/3 | 0,8 |
| linz | 0:00–2:00 | grada alta, campo casi entero | ajuste | rapido | 0/0/36 | — | 0,0 | 0,0 | 0/0/15 | 0/0/15 | 0/0/3 | 0/0/3 | 3,8 |
| linz | 2:00–3:00 | grada alta, campo casi entero | otro tramo | basico | 0/0/26 | — | 0,0 | 0,0 | 0/0/11 | 0/0/11 | 0/0/2 | 0/0/2 | 0,7 |
| linz | 2:00–3:00 | grada alta, campo casi entero | otro tramo | rapido | 0/0/26 | — | 0,0 | 0,0 | 0/0/11 | 0/0/11 | 0/0/2 | 0/0/2 | 4,2 |
| ljutomer | 0:00–2:00 | a ras de suelo, en una esquina y con valla delante | ajuste | basico | 4/6/42 | 0,667 | 0,095 | 0,167 | 1/3/18 | 3/3/18 | 0/0/3 | 0/0/3 | 0,6 |
| ljutomer | 0:00–2:00 | a ras de suelo, en una esquina y con valla delante | ajuste | rapido | 11/20/42 | 0,55 | 0,262 | 0,355 | 5/6/18 | 5/6/18 | 1/4/3 | 0/4/3 | 3,2 |
| ljutomer | 2:00–3:00 | a ras de suelo, en una esquina y con valla delante | otro tramo | basico | 0/0/46 | — | 0,0 | 0,0 | 0/0/12 | 0/0/12 | 0/0/11 | 0/0/11 | 0,6 |
| ljutomer | 2:00–3:00 | a ras de suelo, en una esquina y con valla delante | otro tramo | rapido | 0/0/46 | — | 0,0 | 0,0 | 0/0/12 | 0/0/12 | 0/0/11 | 0/0/11 | 3,0 |
| radomlje | 0:00–2:00 | grada media, hierba artificial | ajuste | basico | 0/0/34 | — | 0,0 | 0,0 | 0/0/17 | 0/0/17 | 0/0/0 | 0/0/0 | 0,7 |
| radomlje | 0:00–2:00 | grada media, hierba artificial | ajuste | rapido | 13/18/34 | 0,722 | 0,382 | 0,5 | 7/9/17 | 6/9/17 | 0/0/0 | 0/0/0 | 3,2 |
| radomlje | 0:00–2:00 | grada media, hierba artificial | ajuste | detallado | 12/12/34 | 1,0 | 0,353 | 0,522 | 6/6/17 | 6/6/17 | 0/0/0 | 0/0/0 | 8,0 |
| radomlje | 2:00–3:00 | grada media, hierba artificial | otro tramo | basico | 0/0/10 | — | 0,0 | 0,0 | 0/0/5 | 0/0/5 | 0/0/0 | 0/0/0 | 0,6 |
| radomlje | 2:00–3:00 | grada media, hierba artificial | otro tramo | rapido | 0/0/10 | — | 0,0 | 0,0 | 0/0/5 | 0/0/5 | 0/0/0 | 0/0/0 | 2,7 |
| radomlje | 2:00–3:00 | grada media, hierba artificial | otro tramo | detallado | 0/0/10 | — | 0,0 | 0,0 | 0/0/5 | 0/0/5 | 0/0/0 | 0/0/0 | 8,6 |

## Mide tu propio vídeo

Los resultados de arriba no dicen cómo irá en tu campo, con tu cámara. Para saberlo hace falta que una persona anote unos minutos de un vídeo tuyo
y comparar. **La precisión con grabaciones de Veo está pendiente de validar**: no se ha medido ninguna.

### Dónde va cada cosa

El vídeo, la anotación y los resultados llevan a personas, muchas veces menores: **nunca en el repositorio**, que es público. Van en `videos-de-prueba`,
dentro de tu carpeta de datos (`~/EntreLineas/videos-de-prueba` si no la has cambiado), o en la carpeta que diga `ENTRELINEAS_VIDEOS_REALES`. La
orden se niega a escribir dentro del repositorio. El vídeo se lee donde esté y no se copia.

### Pasos

Desde `backend`:

```sh
# 1. Plantilla vacía, con cuatro imágenes por tramo para anotar cajas
uv run entrelineas bench --video ~/Movies/partido.mp4 --plantilla mi-partido \
  --tramo "Salida desde atrás=12:00-17:00" --tramo "Transición=31:00-36:00" --tramo "Contraataque=70:30-75:30"
# 2. Rellénala. Esto dice qué falta o qué no cuadra
uv run entrelineas bench --anotacion ~/EntreLineas/videos-de-prueba/mi-partido.json
# 3. Mide
uv run entrelineas bench --video ~/Movies/partido.mp4 --anotacion ~/EntreLineas/videos-de-prueba/mi-partido.json
```

Tres tramos de cinco minutos con situaciones distintas dicen más que quince minutos seguidos. Se mide con el perfil que usa la aplicación si no
eliges; añade `--perfil basico --perfil detallado` para comparar varios, `--tolerancia 0.5` para ser más exigente con el instante (1 s si no se
dice) y `--fotogramas 0` si no vas a anotar cajas. `--perfil rapido --perfil rapido+ventanas` compara, con tus mismas etiquetas, si buscar el balón
otra vez de cerca da más jugadas buenas; con los vídeos públicos no las dio y por eso la aplicación no lo hace ([MODELOS](MODELOS.md)). Lo que tarda sale en la tabla, en minutos de cálculo por minuto de vídeo. Los resultados quedan
en `resultados`, en la carpeta privada, en un `.md` para leer y un `.json` completo.

### Qué va en la anotación

Hay un ejemplo con datos inventados en [`ejemplos/anotacion-plantilla.json`](ejemplos/anotacion-plantilla.json). Los instantes son segundos del archivo de
vídeo (`724.5`) o minutos y segundos entre comillas (`"12:04,5"`), no el reloj del partido.

| Campo | Qué es |
|---|---|
| `esquema`, `version` | Los pone la plantilla. No los cambies |
| `nota`, `anotado_por` | Texto libre para ti. No se usa |
| `video` | `archivo`, `sha256` (la huella, para no medir contra otro vídeo; `null` si no la sabes), `duracion_s` y `tamano` en píxeles |
| `reparto` | `desarrollo` si el vídeo se ha usado para ajustar o depurar algo; `reservado` si no. Un resultado de desarrollo no vale como prueba de cómo irá en otro partido |
| `equipos` | `local` y `visitante`, cada uno con `nombre` (opcional) y `color` de camiseta en ese partido (`#c62828`) |
| `tramos` | Lo que se mide: `nombre`, `desde`, `hasta`. No se pueden pisar; si uno empieza donde acaba otro, lo que caiga en ese instante es del segundo. **Anota todas las jugadas de los cinco tipos que haya dentro**: la que falte contará como propuesta falsa |
| `no_observable` | Ratos de un tramo que no se pueden juzgar: `desde`, `hasta` y `motivo`. Ahí no cuenta ni lo anotado ni lo propuesto |
| `eventos` | Las jugadas: `t`, `tipo` (Recepción, Pase, Pérdida, Recuperación o Tiro) y, si se sabe, `resultado`, `equipo` (`local` o `visitante`) y `dorsal`. O el nombre de un archivo: ver abajo |
| `fotogramas` | Imágenes de referencia: `t`, `imagen`, `personas`, `no_cuentan` y `balon` |
| `personas` | Cada persona del partido que se ve: `caja` `[x, y, ancho, alto]` en píxeles, `equipo` (también `arbitro`) y `dorsal`. Si no se lee el dorsal pero sabes que es la misma de otro fotograma, ponle un nombre tuyo en `persona`. Con `null`, el fotograma está sin anotar y no cuenta; con `[]` dices que no se ve a nadie |
| `no_cuentan` | Cajas de banquillo, público o dudas: ni acierto ni fallo |
| `balon` | `estado` (`visto`, `no_visible` o `dudoso`) y, si se ve, su `centro` `[x, y]` |
| `cambios_identidad` | Opcional: saltos que has visto tú en la aplicación, cuando el contorno de una persona pasa a otra. `t` y `perfil` del análisis (`basico`, `rapido` o `detallado`) |
| `trabajo` | Opcional: el tiempo a mano y el asistido. Ver más abajo |

**Las jugadas se etiquetan antes en la aplicación.** Hazlo en un partido aparte, sin mirar las propuestas, exporta los eventos en JSON, deja el archivo junto
a la anotación y pon su nombre: `"eventos": "etiquetas.json"`. Solo cuentan las acciones confirmadas; un Control vale como Recepción y una Intercepción
como Recuperación. El criterio es el de la aplicación: un pase que corta el rival es un Pase interceptado, una Pérdida y una Recuperación.

No muevas los instantes de los fotogramas de la plantilla: son imágenes que el análisis mira. Con otra, entre tu caja y la pista habría hasta media
décima de movimiento.

### Qué significa cada cifra

Todo se cuenta solo dentro de lo observable y con su recuento al lado. Con menos de cinco casos se avisa: ahí un acierto más cambia el porcentaje
en veinte puntos o más.

| Cifra | Cómo se cuenta |
|---|---|
| aciertos | Propuestas emparejadas una a una con una jugada anotada del mismo tipo, a no más de la tolerancia. Se busca el reparto con más parejas y, entre esos, el de menor error de tiempo. El equipo no decide la pareja: se cuenta aparte |
| falsas, sin proponer | Propuestas sin pareja y jugadas anotadas sin pareja |
| duplicadas | Falsas que caen junto a una jugada que ya tenía su propuesta |
| precisión, exhaustividad, F1 | Aciertos entre propuestas, aciertos entre reales, y su media armónica |
| error mediano, error p90 | Segundos entre la propuesta y la jugada en los aciertos: la mitad está por debajo del primero y nueve de cada diez, del segundo |
| equipo, dorsal, resultado | De los aciertos en que los dos lados lo dicen, cuántos coinciden. El dorsal se mide en una segunda pasada con las personas de los fotogramas de referencia ya señaladas, porque sin señalar a nadie la aplicación no pone jugador |
| vistas, otras cajas | Personas anotadas que el detector encuentra (la mitad de la caja en común) y cajas que no son de nadie anotado |
| balón seguido | Rato en que se sigue algo que se toma por el balón. Si es de verdad el balón lo dice «balón bien situado», en los fotogramas de referencia; «balón inventado» son los fotogramas en que no se ve y aun así se sigue uno |
| % bien asociado | De las veces que alguien identificado sale en un fotograma de referencia, cuántas lo sigue la pista que le corresponde, con una sola pista por persona |
| IDF1 | Lo mismo, contando también las pistas que no siguen a nadie. 1 es perfecto |
| saltos a otra persona | Veces que una pista pasa de una persona a otra entre dos fotogramas de referencia. Es un mínimo: lo que se deshace antes del siguiente no se ve |
| cortes de pista | Veces que a la misma persona la sigue otra pista. No ensucia los datos, pero hay que volver a señalarla |

### A mano frente a asistido

¿Ahorra tiempo revisar propuestas en vez de etiquetar? Solo si al final hay las mismas acciones válidas. Para medirlo:

1. Crea dos partidos con el mismo vídeo. En uno etiqueta un tramo a mano; en el otro, analiza, revisa las propuestas y añade las que falten.
2. Apunta los minutos activos de cada pasada. El editor los enseña en «Trabajo», sin contar pausas de más de un minuto; ponlo a cero antes de
   empezar. En la bandeja de revisión no hay medidor: usa un cronómetro.
3. Exporta los eventos de cada partido en JSON y añade las dos pasadas a `trabajo`: `modo` (`manual` o `asistido`), `tramo`, `orden` (1 la que hiciste
   antes), `minutos`, `clics` si los has contado (`null` si no), `minutos_calculo` del análisis y `eventos`, el nombre del archivo.
4. Repite con otro tramo **en el orden contrario**: en la segunda pasada ya conoces el vídeo y vas más rápido.

Las dos se comparan con los `eventos` de la anotación, que deben ser una tercera revisión, hecha con calma: si son los de la pasada a mano, esa saldrá
perfecta por definición. Si la asistida tarda menos pero deja más jugadas sin etiquetar o más falsas, el informe lo dice y no lo cuenta como ahorro.
Para ver solo esta comparación, sin volver a analizar, no pongas `--video`.
