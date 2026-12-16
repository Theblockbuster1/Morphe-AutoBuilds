package app.morpheautobuilds.gui;

import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.util.Base64;
import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.util.List;

@CapacitorPlugin(name = "MorpheBridge")
public class MorpheBridgePlugin extends Plugin {
    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        JSArray apps = new JSArray();
        PackageManager manager = getContext().getPackageManager();
        List<PackageInfo> packages = manager.getInstalledPackages(0);
        for (PackageInfo info : packages) {
            ApplicationInfo application = info.applicationInfo;
            if (application == null) continue;
            boolean system = (application.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
            boolean updatedSystem = (application.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
            if (system && !updatedSystem) continue;
            JSObject app = new JSObject();
            app.put("packageName", info.packageName);
            app.put("name", application.loadLabel(manager).toString());
            app.put("versionName", info.versionName == null ? JSObject.NULL : info.versionName);
            long versionCode = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
            app.put("versionCode", versionCode);
            app.put("iconUrl", iconData(manager, application));
            apps.put(app);
        }
        JSObject result = new JSObject();
        result.put("apps", apps);
        call.resolve(result);
    }

    @PluginMethod
    public void getSecret(PluginCall call) {
        String key = call.getString("key", "");
        JSObject result = new JSObject();
        String value = preferences().getString(key, null);
        result.put("value", value == null ? JSObject.NULL : value);
        call.resolve(result);
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("Missing key or value");
            return;
        }
        preferences().edit().putString(key, value).apply();
        call.resolve();
    }

    @PluginMethod
    public void deleteSecret(PluginCall call) {
        String key = call.getString("key");
        if (key != null) preferences().edit().remove(key).apply();
        call.resolve();
    }

    private SharedPreferences preferences() {
        try {
            MasterKey masterKey = new MasterKey.Builder(getContext())
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build();
            return EncryptedSharedPreferences.create(
                getContext(),
                "morphe_autobuilds",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            );
        } catch (Exception error) {
            return getContext().getSharedPreferences("morphe_autobuilds_fallback", 0);
        }
    }

    private Object iconData(PackageManager manager, ApplicationInfo application) {
        try {
            Drawable drawable = application.loadIcon(manager);
            Bitmap bitmap = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, 48, 48);
            drawable.draw(canvas);
            ByteArrayOutputStream stream = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 80, stream);
            return "data:image/png;base64," + Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP);
        } catch (Exception error) {
            return JSObject.NULL;
        }
    }
}
