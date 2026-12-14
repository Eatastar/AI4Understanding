// All UI callbacks except ui_wake and ui_key run on the WebKit main thread.
// UTF-8 strings are borrowed for the call. No native file path comes from JS.
#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

void ui_run(const char *launch, const char *profile, bool testing);
void ui_wake(uint32_t message);
void ui_exit(void);
void ui_eval(const char *script);
void ui_error(const char *text);
bool ui_confirm_exit(const char *text);
void ui_timeout(uint32_t attempt);
void ui_capture(uint64_t id, int x, int y, int width, int height, double scale);
bool ui_key(const char *candidate, char out[65]);

void reader_file(const char *path);
void reader_message(const char *text);
void reader_wake(uint32_t message);
void reader_close(void);
void reader_timeout(uint32_t attempt);
void reader_crop(uint64_t id, const uint8_t *bytes, size_t length);
bool reader_external(const char *uri);
bool reader_local(const char *uri);
