#!/bin/sh
set -e
cd "$(dirname "$0")"
SRC=vendor/compiler/source
GEN=build/gen
mkdir -p "$GEN" web

cat > "$GEN/version.h" <<'EOF'
#define VERSION_MAJOR 3
#define VERSION_MINOR 10
#define VERSION_BUILD 11
#define VERSION_STR "3.10.11"
#define VERSION_INT 0x030A
EOF

C=$SRC/compiler
cp "$C/sc2.c" "$GEN/sc2.c"
patch -s "$GEN/sc2.c" runtime/sc2.patch
DEFS="-DLINUX -DHAVE_STDINT_H -DHAVE_INTTYPES_H -DHAVE_UNISTD_H -DNDEBUG -DsNAMEMAX=63 -w"

emcc -O2 $DEFS -I"$GEN" -I"$C" -I"$SRC/linux" -I"$SRC/amx" \
  $C/hashtable/wrap_hashtable.c $C/lstring.c $C/memfile.c \
  $C/sc1.c $GEN/sc2.c $C/sc3.c $C/sc4.c $C/sc5.c $C/sc6.c $C/sc7.c \
  $C/sci18n.c $C/sclist.c $C/scmemfil.c $C/scstate.c $C/scvars.c $SRC/linux/binreloc.c \
  -sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=PawnCC -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 \
  -sALLOW_MEMORY_GROWTH -sSTACK_SIZE=1MB -sENVIRONMENT=web,worker,node \
  -sEXPORTED_RUNTIME_METHODS=FS,callMain,WORKERFS -lworkerfs.js \
  -o web/pawncc.js

ls -la web/*.wasm
