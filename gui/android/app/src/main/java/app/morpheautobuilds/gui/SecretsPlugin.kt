package app.morpheautobuilds.gui

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Token storage. Encrypted when the platform allows it, otherwise ordinary
 * private preferences. Values are never written to the diagnostics log.
 */
@CapacitorPlugin(name = "Secrets")
class SecretsPlugin : Plugin() {
    @PluginMethod
    fun getSecret(call: PluginCall) {
        val key = call.getString("key") ?: ""
        val result = JSObject()
        val value = preferences().getString(key, null)
        result.put("value", value ?: JSObject.NULL)
        call.resolve(result)
    }

    @PluginMethod
    fun setSecret(call: PluginCall) {
        val key = call.getString("key")
        val value = call.getString("value")
        if (key == null || value == null) {
            call.reject("Missing key or value")
            return
        }
        preferences().edit().putString(key, value).apply()
        call.resolve()
    }

    @PluginMethod
    fun deleteSecret(call: PluginCall) {
        val key = call.getString("key")
        if (key != null) preferences().edit().remove(key).apply()
        call.resolve()
    }

    private fun preferences(): SharedPreferences {
        return try {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                context,
                "morphe_autobuilds_secrets",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        } catch (_: Exception) {
            context.getSharedPreferences("morphe_autobuilds_secrets_plain", Context.MODE_PRIVATE)
        }
    }
}
