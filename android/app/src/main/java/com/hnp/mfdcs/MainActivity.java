package com.hnp.mfdcs;

import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * The app's own answer to the back button, read from the page: {@code "handled"} when it
     * closed a dialog or menu, asked about unsaved input or went back a page; anything else —
     * {@code "exit"}, a page that has not loaded, a script error — lets Android do what it does
     * at the root of an app. See the PWA's {@code BackNavigationController}.
     */
    private static final String ASK_THE_PAGE =
            "(function(){try{var h=window.__mfdcsHandleBack;return h?h():'exit';}catch(e){return 'exit';}})()";

    /**
     * Capacitor auto-registers plugins that arrive as npm packages, by reading their metadata at
     * build time. A plugin living in the app's own source is invisible to that, so it has to be
     * named here — and before {@code super.onCreate}, which is where the bridge is built and the
     * plugin registry is frozen. Registered afterwards, {@code window.Capacitor.Plugins.Nfc} is
     * undefined, {@code isNFCSupported()} answers false, and scanning quietly disappears from the
     * app with no error anywhere.
     */
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NfcPlugin.class);
        super.onCreate(savedInstanceState);
        // Without @capacitor/app nothing in Capacitor listens for back, so Android closed the
        // activity on every press — from a dialog, a menu, a half-filled form. Registered after
        // super.onCreate, so this callback is the one the dispatcher asks first.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView == null) {
                    leaveApp(this);
                    return;
                }
                webView.evaluateJavascript(ASK_THE_PAGE, result -> {
                    if (!"\"handled\"".equals(result)) {
                        leaveApp(this);
                    }
                });
            }
        });
    }

    /** Android's own back at the root of the app: the system decides whether that finishes it. */
    private void leaveApp(OnBackPressedCallback callback) {
        callback.setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        callback.setEnabled(true);
    }
}
