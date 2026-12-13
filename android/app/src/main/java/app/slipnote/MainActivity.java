package app.slipnote;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebView;
import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKeys;
import com.getcapacitor.BridgeActivity;

/**
 * The Slipnote app is the hosted web app in a WebView (capacitor.config.ts).
 * This adds the three things the web can't do on its own:
 *  - share sheet: text shared from Instagram opens /share, which starts a keyword on that post;
 *  - deep links: https://<host>/settings/agents?hold=… and slipnote://… open inside the app;
 *  - session at rest: the sign-in cookie is kept in keystore-encrypted storage while the
 *    app is in the background, and removed from the WebView's own (plain) cookie file.
 */
public class MainActivity extends BridgeActivity {
    private static final String[] SESSION_COOKIES = {"__Secure-authjs.session-token", "authjs.session-token"};

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        restoreSession();
        route(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        route(intent);
    }

    @Override
    public void onStart() {
        super.onStart();
        restoreSession();
    }

    @Override
    public void onStop() {
        stashSession();
        super.onStop();
    }

    /** https://host from the configured server URL. */
    private Uri origin() {
        Uri server = Uri.parse(getBridge().getServerUrl());
        return new Uri.Builder().scheme(server.getScheme()).encodedAuthority(server.getEncodedAuthority()).build();
    }

    private void route(Intent intent) {
        if (intent == null) return;
        Uri origin = origin();
        String target = null;
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null) target = origin.buildUpon().path("/share").appendQueryParameter("text", text).build().toString();
        } else if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            Uri data = intent.getData();
            if ("slipnote".equals(data.getScheme())) {
                // slipnote://settings/agents?hold=x -> https://host/settings/agents?hold=x
                String path = "/" + (data.getHost() == null ? "" : data.getHost()) + (data.getEncodedPath() == null ? "" : data.getEncodedPath());
                target = origin.buildUpon().encodedPath(path).encodedQuery(data.getEncodedQuery()).build().toString();
            } else if (origin.getAuthority() != null && origin.getAuthority().equals(data.getAuthority())) {
                target = data.toString();
            }
        }
        if (target == null) return;
        final String url = target;
        WebView web = getBridge().getWebView();
        web.post(() -> web.loadUrl(url));
    }

    private SharedPreferences vault() {
        try {
            return EncryptedSharedPreferences.create(
                "session",
                MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC),
                this,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            );
        } catch (Exception e) {
            return null; // no keystore: the WebView keeps its own cookie, as any browser would
        }
    }

    /** Move the session cookie from the WebView's cookie file into the encrypted vault. */
    private void stashSession() {
        SharedPreferences vault = vault();
        if (vault == null) return;
        String host = origin().toString();
        String all = CookieManager.getInstance().getCookie(host);
        SharedPreferences.Editor edit = vault.edit().clear();
        if (all != null) {
            for (String pair : all.split(";\\s*")) {
                for (String name : SESSION_COOKIES) {
                    if (pair.startsWith(name + "=")) {
                        edit.putString(name, pair.substring(name.length() + 1));
                        CookieManager.getInstance().setCookie(host, name + "=; Path=/; Max-Age=0; Secure; HttpOnly");
                    }
                }
            }
        }
        edit.apply();
        CookieManager.getInstance().flush();
    }

    /** Put the session cookie back for the WebView while the app is in front. */
    private void restoreSession() {
        SharedPreferences vault = vault();
        if (vault == null) return;
        String host = origin().toString();
        for (String name : SESSION_COOKIES) {
            String value = vault.getString(name, null);
            if (value != null) {
                CookieManager.getInstance().setCookie(host, name + "=" + value + "; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax");
            }
        }
        CookieManager.getInstance().flush();
    }
}
