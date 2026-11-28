package com.anypc.enterprise;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * AnyPC Enterprise v3.6.0 — Native Android Client
 * Permite controlar cualquier PC tanto por Internet (Cloud wss://)
 * como por Red Local Wi-Fi (ws://192.168.x.x:5050) con soporte de
 * contraseñas guardadas, trackpad, pinch-to-zoom, gestos táctiles a 60 FPS y teclado móvil.
 */
public class MainActivity extends Activity {

    private WebView webView;
    private static final String LOCAL_ASSET_URL = "file:///android_asset/index.html";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window window = getWindow();
        if (window != null) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                window.setStatusBarColor(Color.parseColor("#070A12"));
                window.setNavigationBarColor(Color.parseColor("#070A12"));
            }
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#070A12"));
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        setallowFileAccessFromFileURLsSafely(settings);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Permite conectar tanto a túneles seguros (wss://) como a IPs locales Wi-Fi (ws://192.168.x.x:5050)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        CookieManager.getInstance().setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        }

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }
        });

        // Cargamos la interfaz embebida en el APK (instantánea, funciona con Internet y también en Wi-Fi sin Internet)
        webView.loadUrl(LOCAL_ASSET_URL);
    }

    @SuppressWarnings("deprecation")
    private void setallowFileAccessFromFileURLsSafely(WebSettings settings) {
        try {
            settings.setAllowFileAccessFromFileURLs(true);
            settings.setAllowUniversalAccessFromFileURLs(true);
        } catch (Exception ignored) {}
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView != null) {
            // Si hay modales, cajón de chat o sesión remota activa, cerrarlos ordenadamente antes de minimizar
            webView.evaluateJavascript(
                "(function(){" +
                "  var tm = document.getElementById('textModal');" +
                "  if (tm && !tm.classList.contains('hidden')) { document.getElementById('btnCancelText').click(); return 'handled'; }" +
                "  var sm = document.getElementById('securityModal');" +
                "  if (sm && !sm.classList.contains('hidden')) { document.getElementById('btnCloseSecurityModal').click(); return 'handled'; }" +
                "  var nm = document.getElementById('customNoticeModal');" +
                "  if (nm && !nm.classList.contains('hidden')) { document.getElementById('btnCloseNoticeModal').click(); return 'handled'; }" +
                "  var cd = document.getElementById('clientChatDrawer');" +
                "  if (cd && !cd.classList.contains('hidden')) { document.getElementById('btnCloseClientChat').click(); return 'handled'; }" +
                "  var wm = document.getElementById('waitingModal');" +
                "  if (wm && !wm.classList.contains('hidden')) { document.getElementById('btnCancelWaiting').click(); return 'handled'; }" +
                "  var rw = document.getElementById('remoteWorkspace');" +
                "  if (rw && !rw.classList.contains('hidden')) { document.getElementById('btnDisconnect').click(); return 'handled'; }" +
                "  return 'none';" +
                "})()",
                new android.webkit.ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (value == null || !value.contains("handled")) {
                            if (webView.canGoBack()) {
                                webView.goBack();
                            } else {
                                moveTaskToBack(true);
                            }
                        }
                    }
                }
            );
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
