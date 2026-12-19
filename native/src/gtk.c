#include "ui.h"
#include "gtk_pad.h"
#include <gtk/gtk.h>
#include <libsecret/secret.h>
#include <webkit2/webkit2.h>
#include <string.h>

static GtkWindow *window;
static WebKitWebView *view;
static const SecretSchema schema = {
    "io.github.Eatastar.AI4Understanding", SECRET_SCHEMA_NONE,
    { { "account", SECRET_SCHEMA_ATTRIBUTE_STRING }, { NULL, 0 } }
};

bool ui_key(const char *candidate, char out[65]) {
    GError *error = NULL;
    char *key = secret_password_lookup_sync(&schema, NULL, &error, "account", "native-v1", NULL);
    if (error) { g_error_free(error); return false; }
    if (!key) {
        if (!secret_password_store_sync(&schema, SECRET_COLLECTION_DEFAULT, "AI4Understanding",
                                        candidate, NULL, &error, "account", "native-v1", NULL)) {
            g_clear_error(&error);
            return false;
        }
        memcpy(out, candidate, 65);
        return true;
    }
    bool ok = strlen(key) == 64;
    if (ok) memcpy(out, key, 65);
    secret_password_free(key);
    return ok;
}

static gboolean deliver(gpointer n) { reader_wake(GPOINTER_TO_UINT(n)); return G_SOURCE_REMOVE; }
void ui_wake(uint32_t n) { g_idle_add(deliver, GUINT_TO_POINTER(n)); }
static gboolean timeout(gpointer n) { reader_timeout(GPOINTER_TO_UINT(n)); return G_SOURCE_REMOVE; }
void ui_timeout(uint32_t n) { g_timeout_add_seconds(30, timeout, GUINT_TO_POINTER(n)); }
void ui_exit(void) { gtk_main_quit(); }
void ui_eval(const char *script) {
    if (view) webkit_web_view_evaluate_javascript(view, script, -1, NULL, NULL, NULL, NULL, NULL);
}

// The bridge runs before the reader mounts, on its top-level page only. Pass
// numeric samples, never raw USB names, device identifiers or system input.
static const char pad_script[] =
    "(()=>{if(location.hostname!=='127.0.0.1'||typeof navigator.getGamepads==='function')return;"
    "let current=null;"
    "Object.defineProperty(navigator,'getGamepads',{value:()=>current?[current]:[]});"
    "window.__ai4uPad=(kind,mask,...axes)=>{"
    "const previous=current;"
    "current=kind?{connected:true,id:['','Xbox','PlayStation','Switch'][kind],"
    "mapping:'standard',index:0,axes:axes.map(x=>x/256),"
    "buttons:Array.from({length:17},(_,i)=>({pressed:!!(mask&(1<<i))}))}:null;"
    "if(!previous!==!current)window.dispatchEvent(new Event(current?'gamepadconnected':'gamepaddisconnected'));"
    "};})();";

static guint pad_timer;
static PadSample last_sample;

static gboolean poll_pad(gpointer unused) {
    const char *uri = webkit_web_view_get_uri(view);
    bool active = gtk_window_is_active(window) && gtk_widget_has_focus(GTK_WIDGET(view))
        && uri && reader_local(uri);
    PadSample sample = {0};
    if (active) sample = pad_read();
    else pad_close();
    if (memcmp(&sample, &last_sample, sizeof sample)) {
        last_sample = sample;
        char script[128];
        g_snprintf(script, sizeof script, "window.__ai4uPad?.(%d,%d,%d,%d,%d,%d)",
            sample.family, sample.buttons, sample.axes[0], sample.axes[1], sample.axes[2], sample.axes[3]);
        ui_eval(script);
    }
    pad_timer = g_timeout_add(sample.family ? 16 : 650, poll_pad, NULL);
    return G_SOURCE_REMOVE;
}

static int alert(const char *text, bool ask) {
    if (!window && !gtk_init_check(NULL, NULL)) { g_printerr("%s\n", text); return GTK_RESPONSE_CANCEL; }
    GtkWidget *d = gtk_message_dialog_new(window, GTK_DIALOG_MODAL, ask ? GTK_MESSAGE_WARNING : GTK_MESSAGE_ERROR,
                                          ask ? GTK_BUTTONS_YES_NO : GTK_BUTTONS_OK, "%s", text);
    if (ask) gtk_dialog_set_default_response(GTK_DIALOG(d), GTK_RESPONSE_NO);
    int result = gtk_dialog_run(GTK_DIALOG(d));
    gtk_widget_destroy(d);
    return result;
}
bool ui_confirm_exit(const char *s) { return alert(s, true) == GTK_RESPONSE_YES; }
void ui_error(const char *s) { alert(s, false); }
static gboolean closing(GtkWidget *w, GdkEvent *ev, gpointer data) { reader_close(); return TRUE; }

static void message(WebKitUserContentManager *manager, WebKitJavascriptResult *result, gpointer data) {
    JSCValue *v = webkit_javascript_result_get_js_value(result);
    if (!jsc_value_is_string(v)) return;
    g_autofree char *s = jsc_value_to_string(v);
    reader_message(s);
}

static gboolean policy(WebKitWebView *web, WebKitPolicyDecision *decision,
                       WebKitPolicyDecisionType type, gpointer data) {
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
    WebKitNavigationAction *a = webkit_navigation_policy_decision_get_navigation_action(
        WEBKIT_NAVIGATION_POLICY_DECISION(decision));
    const char *uri = webkit_uri_request_get_uri(webkit_navigation_action_get_request(a));
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION && uri &&
        (reader_local(uri) || !strcmp(uri, "about:srcdoc") || !strcmp(uri, "about:blank") ||
         g_str_has_prefix(uri, "blob:"))) return FALSE;
    if (webkit_navigation_action_is_user_gesture(a) && reader_external(uri))
        gtk_show_uri_on_window(window, uri, GDK_CURRENT_TIME, NULL);
    webkit_policy_decision_ignore(decision);
    return TRUE;
}

static gboolean choose(WebKitWebView *web, WebKitFileChooserRequest *request, gpointer data) {
    GtkWidget *dialog = gtk_file_chooser_dialog_new("AI4Understanding", window, GTK_FILE_CHOOSER_ACTION_OPEN,
                                                   "_Cancel", GTK_RESPONSE_CANCEL, "_Open", GTK_RESPONSE_ACCEPT, NULL);
    GtkFileChooser *chooser = GTK_FILE_CHOOSER(dialog);
    gtk_file_chooser_set_select_multiple(chooser, webkit_file_chooser_request_get_select_multiple(request));
    gtk_file_chooser_set_local_only(chooser, TRUE);
    gtk_dialog_set_default_response(GTK_DIALOG(dialog), GTK_RESPONSE_ACCEPT);
    if (gtk_dialog_run(GTK_DIALOG(dialog)) == GTK_RESPONSE_ACCEPT) {
        GSList *paths = gtk_file_chooser_get_filenames(chooser);
        const char **files = g_new0(const char *, g_slist_length(paths) + 1);
        int i = 0;
        for (GSList *item = paths; item; item = item->next) {
            files[i++] = item->data;
            reader_file(item->data);
        }
        if (i) webkit_file_chooser_request_select_files(request, files);
        else webkit_file_chooser_request_cancel(request);
        g_free(files);
        g_slist_free_full(paths, g_free);
    } else webkit_file_chooser_request_cancel(request);
    gtk_widget_destroy(dialog);
    return TRUE;
}

const char *ui_download_directory(void) {
    return g_get_user_special_dir(G_USER_DIRECTORY_DOWNLOAD);
}

static gboolean save(WebKitDownload *download, const gchar *name, gpointer data) {
    GtkWidget *dialog = gtk_file_chooser_dialog_new("AI4Understanding", window, GTK_FILE_CHOOSER_ACTION_SAVE,
                                                   "_Cancel", GTK_RESPONSE_CANCEL, "_Save", GTK_RESPONSE_ACCEPT, NULL);
    GtkFileChooser *chooser = GTK_FILE_CHOOSER(dialog);
    g_autofree char *base = g_path_get_basename(name);
    gtk_file_chooser_set_current_name(chooser, base);
    gtk_file_chooser_set_do_overwrite_confirmation(chooser, TRUE);
    const char *dir = g_get_user_special_dir(G_USER_DIRECTORY_DOWNLOAD);
    if (dir) gtk_file_chooser_set_current_folder(chooser, dir);
    if (gtk_dialog_run(GTK_DIALOG(dialog)) == GTK_RESPONSE_ACCEPT) {
        g_autofree char *uri = gtk_file_chooser_get_uri(chooser);
        webkit_download_set_allow_overwrite(download, TRUE);
        webkit_download_set_destination(download, uri);
    } else webkit_download_cancel(download);
    gtk_widget_destroy(dialog);
    return TRUE;
}
static void download(WebKitWebContext *ctx, WebKitDownload *item, gpointer data) {
    const char *uri = webkit_uri_request_get_uri(webkit_download_get_request(item));
    if (!uri || !g_str_has_prefix(uri,"blob:")) { webkit_download_cancel(item); return; }
    g_signal_connect(item, "decide-destination", G_CALLBACK(save), NULL);
}

typedef struct { uint64_t id; int x,y,w,h; double scale; } Crop;
static cairo_status_t append(void *v, const unsigned char *p, unsigned int n) {
    GByteArray *buf = v;
    if (buf->len <= 1048576) g_byte_array_append(buf, p, n);
    return CAIRO_STATUS_SUCCESS;
}
static void captured(GObject *obj, GAsyncResult *res, gpointer data) {
    Crop *c = data;
    cairo_surface_t *src = webkit_web_view_get_snapshot_finish(WEBKIT_WEB_VIEW(obj), res, NULL);
    GByteArray *buf = g_byte_array_new();
    if (src && cairo_surface_get_type(src) == CAIRO_SURFACE_TYPE_IMAGE) {
        int vw = gtk_widget_get_allocated_width(GTK_WIDGET(view)), vh = gtk_widget_get_allocated_height(GTK_WIDGET(view));
        int sw = cairo_image_surface_get_width(src), sh = cairo_image_surface_get_height(src);
        double d = vw > 0 ? (double)sw/vw : 0;
        int w = (int)(c->w*d*c->scale+0.5), h = (int)(c->h*d*c->scale+0.5);
        if (vw >= c->x+c->w && vh >= c->y+c->h && sh >= (c->y+c->h)*d &&
            w>0 && h>0 && w<=1800 && h<=1800 && w*h<=2000000) {
            cairo_surface_set_device_scale(src, 1.0, 1.0);
            cairo_surface_t *out = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, w, h);
            cairo_t *cr = cairo_create(out);
            cairo_scale(cr,c->scale,c->scale);
            cairo_set_source_surface(cr,src,-c->x*d,-c->y*d);
            cairo_paint(cr);
            cairo_destroy(cr);
            if (cairo_surface_write_to_png_stream(out,append,buf) != CAIRO_STATUS_SUCCESS)
                g_byte_array_set_size(buf,0);
            cairo_surface_destroy(out);
        }
    }
    reader_crop(c->id,buf->data,buf->len);
    if (src) cairo_surface_destroy(src);
    g_byte_array_unref(buf);
    g_free(c);
}
void ui_capture(uint64_t id, int x, int y, int w, int h, double scale) {
    Crop *c = g_new(Crop,1);
    *c = (Crop){id,x,y,w,h,scale};
    webkit_web_view_get_snapshot(view, WEBKIT_SNAPSHOT_REGION_VISIBLE, WEBKIT_SNAPSHOT_OPTIONS_NONE,
                                NULL, captured, c);
}

void ui_run(const char *launch, const char *profile, bool testing) {
    gtk_init(NULL, NULL);
    g_set_application_name("AI4Understanding");
    window = GTK_WINDOW(gtk_window_new(GTK_WINDOW_TOPLEVEL));
    gtk_window_set_title(window, "AI4Understanding");
    gtk_window_set_icon_name(window, "ai4understanding-rust");
    gtk_window_set_default_size(window, 1180, 810);
    g_autofree char *store = g_build_filename(profile, "WebKit", NULL);
    g_autofree char *cache = g_build_filename(testing ? profile : g_get_user_cache_dir(),"ai4understanding-rust",NULL);
    WebKitWebsiteDataManager *manager = webkit_website_data_manager_new(
        "base-data-directory",store,"base-cache-directory",cache,NULL);
    WebKitWebContext *context = webkit_web_context_new_with_website_data_manager(manager);
    webkit_web_context_set_sandbox_enabled(context, TRUE);
    view = WEBKIT_WEB_VIEW(webkit_web_view_new_with_context(context));
    WebKitUserContentManager *content = webkit_web_view_get_user_content_manager(view);
    WebKitUserScript *script = webkit_user_script_new(pad_script, WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
        WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, NULL, NULL);
    webkit_user_content_manager_add_script(content, script);
    webkit_user_script_unref(script);
    g_signal_connect(content,"script-message-received::ai4u",G_CALLBACK(message),NULL);
    webkit_user_content_manager_register_script_message_handler(content,"ai4u");
    g_signal_connect(view,"decide-policy",G_CALLBACK(policy),NULL);
    g_signal_connect(view,"run-file-chooser",G_CALLBACK(choose),NULL);
    g_signal_connect(context,"download-started",G_CALLBACK(download),NULL);
    g_signal_connect(window,"delete-event",G_CALLBACK(closing),NULL);
    gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(view));
    gtk_widget_show_all(GTK_WIDGET(window));
    gtk_widget_grab_focus(GTK_WIDGET(view));
    if (pad_start()) pad_timer = g_timeout_add(250, poll_pad, NULL);
    webkit_web_view_load_uri(view,launch);
    gtk_main();
    if (pad_timer) {
        g_source_remove(pad_timer);
        pad_close();
        SDL_QuitSubSystem(SDL_INIT_GAMECONTROLLER);
    }
    gtk_widget_destroy(GTK_WIDGET(window));
    view = NULL; window = NULL;
    g_object_unref(context);
    g_object_unref(manager);
}
