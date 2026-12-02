package com.stonfagames.kabinet

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    // kabinet:// links (family invites). Kept until Dart asks, or sent at once if Dart is running.
    private var pendingLink: String? = null
    private var links: MethodChannel? = null

    companion object {
        /** The one live MainActivity in this process, so LaunchActivity never has to start another. */
        @Volatile var current: java.lang.ref.WeakReference<MainActivity>? = null

        /** A notification, widget or link start that arrived while Android had destroyed MainActivity. */
        @Volatile var heldIntent: Intent? = null

        /** image_picker_android's request codes (gallery, camera, media; 0.8.13). */
        val PICKER_REQUEST_CODES = intArrayOf(2342, 2343, 2346, 2347, 2348, 2352, 2353)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        pendingLink = intent?.data?.takeIf { it.scheme == "kabinet" }?.toString()
        super.onCreate(savedInstanceState)
        current = java.lang.ref.WeakReference(this)
    }

    override fun onResume() {
        super.onResume()
        current = java.lang.ref.WeakReference(this)
        heldIntent?.let {
            heldIntent = null
            deliver(it)
        }
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    /** Hands a start from outside (notification tap, widget, link) to this activity, as onNewIntent. */
    fun deliver(intent: Intent) {
        setIntent(intent)
        onNewIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        // A notification, widget or link tap shows its screen at once: close a photo picker this
        // activity opened (image_picker's request codes), which would otherwise stay on top and
        // hide the dose screen. The picker answers "cancelled"; the snap step and photos are kept.
        // The home screen icon never comes here (LaunchActivity), so an open picker stays open then.
        val fromLauncher = intent.action == Intent.ACTION_MAIN && intent.hasCategory(Intent.CATEGORY_LAUNCHER) && intent.data == null
        if (!fromLauncher) for (code in PICKER_REQUEST_CODES) runCatching { finishActivity(code) }
        super.onNewIntent(intent)
        val link = intent.data?.takeIf { it.scheme == "kabinet" }?.toString() ?: return
        val ch = links
        if (ch != null) ch.invokeMethod("link", link) else pendingLink = link
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        links = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "kabinet/links").apply {
            setMethodCallHandler { call, result ->
                if (call.method == "take") {
                    result.success(pendingLink)
                    pendingLink = null
                } else result.notImplemented()
            }
        }
        // A test phone: our emulator runs set kabinet_test_device, and Firebase Test Lab (which runs
        // Play's pre-launch reports) sets firebase.test.lab. Its checks never count as real use.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "kabinet/device").setMethodCallHandler { call, result ->
            if (call.method == "isTest") {
                val r = contentResolver
                val test = runCatching {
                    android.provider.Settings.Global.getString(r, "kabinet_test_device") == "1" ||
                        android.provider.Settings.System.getString(r, "firebase.test.lab") == "true"
                }.getOrDefault(false)
                result.success(test)
            } else result.notImplemented()
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "kabinet/icon").setMethodCallHandler { call, result ->
            when (call.method) {
                "current" -> result.success(AppIcons.current(this))
                "set" -> {
                    val id = call.argument<String>("id")
                    if (id == null || id !in AppIcons.ALIASES) result.error("bad_icon", "Unknown icon", null)
                    else {
                        AppIcons.set(this, id)
                        result.success(id)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }
}

/**
 * The home screen icon. Exactly one launcher alias is enabled at a time: the new one is turned on
 * before the others are turned off, both without killing the app, so there is never a moment with
 * no launcher entry. The choice is stored by Android itself, so it survives updates.
 */
object AppIcons {
    val ALIASES = mapOf("classic" to ".IconClassic", "doodle" to ".IconDoodle", "night" to ".IconNight")

    private fun component(ctx: android.content.Context, alias: String) = ComponentName(ctx.packageName, ctx.packageName + alias)

    fun current(ctx: android.content.Context): String {
        val pm = ctx.packageManager
        for ((id, alias) in ALIASES) {
            val state = pm.getComponentEnabledSetting(component(ctx, alias))
            val on = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && id == "classic")
            if (on) return id
        }
        return "classic"
    }

    fun set(ctx: android.content.Context, id: String) {
        val pm = ctx.packageManager
        val flags = PackageManager.DONT_KILL_APP
        pm.setComponentEnabledSetting(component(ctx, ALIASES.getValue(id)), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, flags)
        for ((other, alias) in ALIASES) {
            if (other != id) pm.setComponentEnabledSetting(component(ctx, alias), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, flags)
        }
    }
}
