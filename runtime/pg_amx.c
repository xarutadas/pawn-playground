#include <emscripten.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "amx.h"
#include "amxdbg.h"

int AMXAPI amx_CoreInit(AMX *amx);
int AMXAPI amx_StringInit(AMX *amx);
int AMXAPI amx_FloatInit(AMX *amx);

int amx_printstring(AMX *a, cell *cstr, void *info) { return 0; }

static AMX amx;
static AMX_DBG dbg;
static int has_dbg;
static cell last_cip;
static cell retval;
static unsigned char *program;
static char namebuf[256];
static char wherebuf[512];

EM_JS(cell, js_native, (AMX *a, int index, const cell *params), {
  return Module.onNative(a, index, params);
});

static cell AMXAPI js_marker(AMX *a, const cell *params) { return 0; }

static ucell *native_slot(AMX *a, int i) {
  AMX_HEADER *hdr = (AMX_HEADER *)a->base;
  return (ucell *)(a->base + hdr->natives + i * hdr->defsize);
}

static int AMXAPI callback(AMX *a, cell index, cell *result, const cell *params) {
  ucell addr = *native_slot(a, index);
  a->error = AMX_ERR_NONE;
  *result = addr == (ucell)js_marker ? js_native(a, index, params) : ((AMX_NATIVE)addr)(a, params);
  return a->error;
}

static int AMXAPI dbg_hook(AMX *a) {
  last_cip = a->cip;
  return AMX_ERR_NONE;
}

EMSCRIPTEN_KEEPALIVE int pg_load(const unsigned char *buf, int size) {
  AMX_HEADER *hdr = (AMX_HEADER *)buf;
  if (size < (int)sizeof(AMX_HEADER) || hdr->magic != AMX_MAGIC) return AMX_ERR_FORMAT;
  if (has_dbg) dbg_FreeInfo(&dbg);
  has_dbg = 0;
  free(program);
  program = malloc(hdr->stp);
  if (!program) return AMX_ERR_MEMORY;
  memcpy(program, buf, size);
  memset(&amx, 0, sizeof amx);
  int err = amx_Init(&amx, program);
  if (err) return err;
  amx_CoreInit(&amx);
  amx_StringInit(&amx);
  amx_FloatInit(&amx);
  int n = 0;
  amx_NumNatives(&amx, &n);
  for (int i = 0; i < n; i++)
    if (!*native_slot(&amx, i)) *native_slot(&amx, i) = (ucell)js_marker;
  amx.flags |= AMX_FLAG_NTVREG;
  amx_SetCallback(&amx, callback);
  FILE *fp = fmemopen((void *)buf, size, "rb");
  if (fp) {
    has_dbg = dbg_LoadInfo(&dbg, fp) == AMX_ERR_NONE;
    fclose(fp);
  }
  if (has_dbg) amx_SetDebugHook(&amx, dbg_hook);
  last_cip = 0;
  return AMX_ERR_NONE;
}

EMSCRIPTEN_KEEPALIVE const char *pg_where(void) {
  const char *file = "?", *func = "?";
  long line = 0;
  if (!has_dbg) return "";
  dbg_LookupFile(&dbg, last_cip, &file);
  dbg_LookupLine(&dbg, last_cip, &line);
  dbg_LookupFunction(&dbg, last_cip, &func);
  snprintf(wherebuf, sizeof wherebuf, "%s|%ld|%s", file, line + 1, func);
  return wherebuf;
}

EMSCRIPTEN_KEEPALIVE int pg_num_natives(void) { int n = 0; amx_NumNatives(&amx, &n); return n; }
EMSCRIPTEN_KEEPALIVE int pg_native_is_c(int i) { return *native_slot(&amx, i) != (ucell)js_marker; }
EMSCRIPTEN_KEEPALIVE const char *pg_native_name(int i) { amx_GetNative(&amx, i, namebuf); return namebuf; }
EMSCRIPTEN_KEEPALIVE int pg_num_publics(void) { int n = 0; amx_NumPublics(&amx, &n); return n; }
EMSCRIPTEN_KEEPALIVE const char *pg_public_name(int i) { amx_GetPublic(&amx, i, namebuf); return namebuf; }
EMSCRIPTEN_KEEPALIVE int pg_has_main(void) { return ((AMX_HEADER *)amx.base)->cip >= 0; }
EMSCRIPTEN_KEEPALIVE int pg_find_public(const char *name) { int i; return amx_FindPublic(&amx, name, &i) ? -2 : i; }
EMSCRIPTEN_KEEPALIVE cell *pg_addr(cell amx_addr) { cell *p = NULL; amx_GetAddr(&amx, amx_addr, &p); return p; }
EMSCRIPTEN_KEEPALIVE void pg_raise(int err) { amx_RaiseError(&amx, err); }
EMSCRIPTEN_KEEPALIVE cell pg_begin(void) { return amx.hea; }
EMSCRIPTEN_KEEPALIVE void pg_push(cell v) { amx_Push(&amx, v); }
EMSCRIPTEN_KEEPALIVE void pg_push_string(const char *s) { cell a; amx_PushString(&amx, &a, NULL, s, 0, 0); }
EMSCRIPTEN_KEEPALIVE cell pg_retval(void) { return retval; }

EMSCRIPTEN_KEEPALIVE int pg_exec(int index, cell mark) {
  int err = amx_Exec(&amx, &retval, index);
  amx_Release(&amx, mark);
  return err;
}
