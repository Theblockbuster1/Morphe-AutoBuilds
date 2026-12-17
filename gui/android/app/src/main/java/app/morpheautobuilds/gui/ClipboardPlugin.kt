package app.morpheautobuilds.gui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Copies the OAuth device code.
 *
 * The code arrives after a network round trip, so the WebView no longer has the
 * tap that started sign-in. `navigator.clipboard` refuses that write. The system
 * clipboard does not.
 */
@CapacitorPlugin(name = "Clipboard")
class ClipboardPlugin : Plugin() {
    @PluginMethod
    fun write(call: PluginCall) {
        val text = call.getString("text")
        if (text.isNullOrEmpty()) {
            call.reject("Missing text")
            return
        }
        val host = activity
        if (host == null) {
            call.reject("Could not access the clipboard.")
            return
        }
        host.runOnUiThread {
            try {
                val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                manager.setPrimaryClip(ClipData.newPlainText("oauth-code", text))
                call.resolve()
            } catch (error: Exception) {
                call.reject("Could not access the clipboard.", error)
            }
        }
    }
}
