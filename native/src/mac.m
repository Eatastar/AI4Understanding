#import <Cocoa/Cocoa.h>
#import <Security/Security.h>
#import <WebKit/WebKit.h>
#import "ui.h"

static NSWindow *window;
static WKWebView *view;
static BOOL quitting;

bool ui_key(const char *candidate, char out[65]) {
    @autoreleasepool {
        NSDictionary *query = @{
            (__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService:@"io.github.Eatastar.AI4Understanding",
            (__bridge id)kSecAttrAccount:@"native-v1"
        };
        NSMutableDictionary *search = [query mutableCopy];
        search[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef result = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)search, &result);
        NSData *data = CFBridgingRelease(result);
        if (status == errSecItemNotFound) {
            NSMutableDictionary *item = [query mutableCopy];
            data = [NSData dataWithBytes:candidate length:64];
            item[(__bridge id)kSecValueData] = data;
            item[(__bridge id)kSecAttrLabel] = @"AI4Understanding";
            status = SecItemAdd((__bridge CFDictionaryRef)item, NULL);
        }
        if (status != errSecSuccess || data.length != 64) return false;
        memcpy(out,data.bytes,64);
        out[64] = 0;
        return true;
    }
}

void ui_wake(uint32_t n) { dispatch_async(dispatch_get_main_queue(), ^{ reader_wake(n); }); }
void ui_timeout(uint32_t n) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30*NSEC_PER_SEC),dispatch_get_main_queue(),^{ reader_timeout(n); });
}
void ui_exit(void) {
    quitting = YES;
    [NSApp stop:nil];
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint
                        modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:YES];
}
void ui_eval(const char *script) { [view evaluateJavaScript:@(script) completionHandler:nil]; }
static bool alert(const char *text, bool ask) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSAlert *a = [NSAlert new];
        a.messageText = @"AI4Understanding";
        a.informativeText = @(text);
        if (ask) {
            [a addButtonWithTitle:NSLocalizedString(@"Cancel",nil)];
            [a addButtonWithTitle:NSLocalizedString(@"Quit",nil)];
        }
        return [a runModal] == NSAlertSecondButtonReturn;
    }
}
bool ui_confirm_exit(const char *s) { return alert(s,true); }
void ui_error(const char *s) { alert(s,false); }

void ui_capture(uint64_t idNum,int x,int y,int w,int h,double scale) {
    WKSnapshotConfiguration *c = [WKSnapshotConfiguration new];
    c.rect = CGRectMake(x,y,w,h);
    if (!CGRectContainsRect(view.bounds,c.rect)) { reader_crop(idNum,NULL,0); return; }
    c.snapshotWidth = @(w*scale);
    [view takeSnapshotWithConfiguration:c completionHandler:^(NSImage *img, NSError *error) {
        CGImageRef image = [img CGImageForProposedRect:NULL context:nil hints:nil];
        if (!image || error) { reader_crop(idNum,NULL,0); return; }
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:image];
        NSData *bytes = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        reader_crop(idNum,bytes.bytes,bytes.length);
    }];
}

@interface Reader : NSObject <NSApplicationDelegate,NSWindowDelegate,WKUIDelegate,WKNavigationDelegate,
                             WKScriptMessageHandler, WKDownloadDelegate>
@end
@implementation Reader
- (BOOL)windowShouldClose:(NSWindow *)sender { reader_close(); return NO; }
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
    if (quitting) return NSTerminateNow;
    reader_close();
    return NSTerminateCancel;
}
- (void)userContentController:(WKUserContentController *)ctl didReceiveScriptMessage:(WKScriptMessage *)message {
    if (message.frameInfo.isMainFrame && [message.body isKindOfClass:NSString.class])
        reader_message([message.body UTF8String]);
}
- (void)webView:(WKWebView *)web runOpenPanelWithParameters:(WKOpenPanelParameters *)params
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completion {
    if (!frame.isMainFrame) { completion(nil); return; }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = params.allowsMultipleSelection;
    panel.canChooseDirectories = NO;
    [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        if (response != NSModalResponseOK) { completion(nil); return; }
        for (NSURL *url in panel.URLs) if (url.fileURL) reader_file(url.fileSystemRepresentation);
        completion(panel.URLs);
    }];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *url = action.request.URL;
    const char *uri = url.absoluteString.UTF8String;
    if (action.shouldPerformDownload && [url.scheme isEqual:@"blob"]) {
        decide(WKNavigationActionPolicyDownload);
    } else if (action.targetFrame && (reader_local(uri) || (!action.targetFrame.isMainFrame &&
                ([url.absoluteString isEqual:@"about:srcdoc"] || [url.absoluteString isEqual:@"about:blank"])))) {
        decide(WKNavigationActionPolicyAllow);
    } else {
        if (action.navigationType == WKNavigationTypeLinkActivated && action.sourceFrame.isMainFrame &&
            reader_external(uri)) [[NSWorkspace sharedWorkspace] openURL:url];
        decide(WKNavigationActionPolicyCancel);
    }
}
- (void)webView:(WKWebView *)web navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
    download.delegate = self;
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response
    suggestedFilename:(NSString *)filename completionHandler:(void (^)(NSURL *))completion {
    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = filename.lastPathComponent;
    [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse responseCode) {
        completion(responseCode == NSModalResponseOK ? panel.URL : nil);
    }];
}
- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)resumeData {
    if (error.code != NSURLErrorCancelled) ui_error(error.localizedDescription.UTF8String);
}
@end

static void menu(void) {
    NSMenu *bar = [NSMenu new];
    NSMenuItem *app = [bar addItemWithTitle:@"" action:nil keyEquivalent:@""];
    NSMenu *a = [NSMenu new];
    [a addItemWithTitle:@"Hide AI4Understanding" action:@selector(hide:) keyEquivalent:@"h"];
    [a addItemWithTitle:@"Quit AI4Understanding" action:@selector(terminate:) keyEquivalent:@"q"];
    app.submenu = a;
    NSMenuItem *edit = [bar addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
    NSMenu *e = [[NSMenu alloc] initWithTitle:@"Edit"];
    [e addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [e addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [e addItem:[NSMenuItem separatorItem]];
    [e addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [e addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [e addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [e addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    edit.submenu = e;
    NSMenuItem *win = [bar addItemWithTitle:@"Window" action:nil keyEquivalent:@""];
    NSMenu *w = [[NSMenu alloc] initWithTitle:@"Window"];
    [w addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [w addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    win.submenu = w;
    NSApp.mainMenu = bar;
}
void ui_run(const char *launch, const char *profile, bool testing) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        Reader *reader = [Reader new];
        NSApp.delegate = reader;
        menu();
        WKWebViewConfiguration *config = [WKWebViewConfiguration new];
        // Use a fresh, separate persistent store so CI also exercises IndexedDB writes.
        if (testing) config.websiteDataStore = [WKWebsiteDataStore dataStoreForIdentifier:[NSUUID UUID]];
        [config.userContentController addScriptMessageHandler:reader name:@"ai4u"];
        view = [[WKWebView alloc] initWithFrame:NSMakeRect(0,0,1180,810) configuration:config];
        view.navigationDelegate = reader;
        view.UIDelegate = reader;
        window = [[NSWindow alloc] initWithContentRect:view.frame styleMask:NSWindowStyleMaskTitled |
                  NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                  backing:NSBackingStoreBuffered defer:NO];
        window.title = @"AI4Understanding";
        window.delegate = reader;
        window.contentView = view;
        [window center];
        [window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
        [view loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@(launch)]]];
        [NSApp run];
        [window orderOut:nil];
        [config.userContentController removeScriptMessageHandlerForName:@"ai4u"];
        view = nil;
        window = nil;
    }
}
