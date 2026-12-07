package app.booruplane.plugin.mobile

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean

@InvokeArg
class OpenLoginSheetArgs {
    var url: String? = null
    var initScript: String? = null
    var proxyUrl: String? = null
    var resetSession: Boolean? = null
}

@InvokeArg
class SessionWorkerArgs {
    var url: String? = null
    var initScript: String? = null
    var evalScript: String? = null
    var evalOnly: Boolean? = null
    var proxyUrl: String? = null
    var timeoutMs: Long? = null
}

@InvokeArg
class SaveGalleryArgs {
    var filePath: String? = null
    var filename: String? = null
    var mimeType: String? = null
}

@InvokeArg
class ShareFileArgs {
    var filePath: String? = null
    var mimeType: String? = null
}

@InvokeArg
class ToggleFlagArgs {
    var enabled: Boolean? = null
}

private class VolumeKeyWindowCallback(
    private val delegate: Window.Callback,
    private val onKeyEvent: (KeyEvent) -> Boolean
) : Window.Callback by delegate {
    override fun dispatchKeyEvent(event: KeyEvent?): Boolean {
        if (event != null && onKeyEvent(event)) {
            return true
        }
        return delegate.dispatchKeyEvent(event)
    }
}

@TauriPlugin
class BooruMobilePlugin(private val activity: Activity) : Plugin(activity) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var mainWebView: WebView? = null
    private var activeLoginDialog: Dialog? = null
    private var workerWebView: WebView? = null
    private var workerResultCallback: ((String) -> Unit)? = null
    private var workerInitScript: String = ""
    private var appliedProxyUrl: String? = null
    @Volatile
    private var volumeKeyPagingEnabled: Boolean = false
    private var windowCallbackInstalled: Boolean = false
    private var backCallbackInstalled: Boolean = false

    private val backPressedCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            dispatchWindowEvent("bp:mobile-back", null)
        }
    }

    override fun load(webView: WebView) {
        super.load(webView)
        mainWebView = webView
        activity.runOnUiThread {
            installBackCallbackIfNeeded()
            installWindowCallbackIfNeeded()
        }
    }

    private fun installBackCallbackIfNeeded() {
        if (backCallbackInstalled) return
        val appCompat = activity as? AppCompatActivity ?: return
        appCompat.onBackPressedDispatcher.addCallback(appCompat, backPressedCallback)
        backCallbackInstalled = true
    }

    private fun installWindowCallbackIfNeeded() {
        if (windowCallbackInstalled) return
        val win = activity.window ?: return
        val existing = win.callback ?: return
        if (existing !is VolumeKeyWindowCallback) {
            win.callback = VolumeKeyWindowCallback(existing) { event ->
                if (!volumeKeyPagingEnabled || activeLoginDialog != null) {
                    return@VolumeKeyWindowCallback false
                }
                val code = event.keyCode
                if (code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN) {
                    return@VolumeKeyWindowCallback false
                }
                if (event.action == KeyEvent.ACTION_DOWN) {
                    val dir = if (code == KeyEvent.KEYCODE_VOLUME_UP) "up" else "down"
                    dispatchWindowEvent("bp:volume-key", "{\"direction\":\"$dir\"}")
                }
                true
            }
        }
        windowCallbackInstalled = true
    }

    private fun dispatchWindowEvent(eventName: String, detailJson: String?) {
        val js = if (detailJson != null) {
            "window.dispatchEvent(new CustomEvent('$eventName', { detail: $detailJson }));"
        } else {
            "window.dispatchEvent(new CustomEvent('$eventName'));"
        }
        activity.runOnUiThread {
            mainWebView?.evaluateJavascript(js, null)
        }
    }

    companion object {
        private val BLOCKED_AD_DOMAINS = listOf(
            "magsrv.com",
            "tsyndicate.com",
            "tybacogytygogi.com",
            "rokavitynagejy.com",
            "smartfloralab.com",
            "bkcdn.net",
            "gamingadlt.com",
            "moneygrubbingwhore.com"
        )
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            activity.resources.displayMetrics
        ).toInt()
    }

    private fun isBlockedAdHost(host: String): Boolean {
        val lower = host.trimEnd('.').lowercase()
        return BLOCKED_AD_DOMAINS.any { ad -> lower == ad || lower.endsWith(".$ad") }
    }

    private fun isLoginNavigationAllowed(uri: Uri?): Boolean {
        if (uri == null) return false
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        val host = uri.host?.trimEnd('.')?.lowercase() ?: return false
        if (host.isEmpty() || isBlockedAdHost(host)) return false
        if (host == "challenges.cloudflare.com") return true
        return host == "rule34.xxx" || host.endsWith(".rule34.xxx")
    }

    private fun readRule34CookieString(): String? {
        val cm = CookieManager.getInstance()
        cm.flush()
        val raw = cm.getCookie("https://rule34.xxx/")?.trim()
        return if (raw.isNullOrEmpty()) null else raw
    }

    private fun applyProxyIfSupported(proxyUrl: String?, onDone: () -> Unit) {
        val clean = proxyUrl?.trim().orEmpty().ifEmpty { null }
        if (clean == appliedProxyUrl) {
            onDone()
            return
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            onDone()
            return
        }
        val executor = Executor { r -> mainHandler.post(r) }
        try {
            if (clean == null) {
                appliedProxyUrl = null
                ProxyController.getInstance().clearProxyOverride(executor) { onDone() }
            } else {
                val config = ProxyConfig.Builder()
                    .addProxyRule(clean)
                    .addBypassRule("127.0.0.1")
                    .addBypassRule("localhost")
                    .addBypassRule("*.localhost")
                    .addBypassRule("<local>")
                    .build()
                appliedProxyUrl = clean
                ProxyController.getInstance().setProxyOverride(config, executor) { onDone() }
            }
        } catch (_: Throwable) {
            onDone()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(wv: WebView) {
        wv.setBackgroundColor(Color.parseColor("#040405"))
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(wv, true)
    }

    private fun destroyWorkerWebView() {
        workerResultCallback = null
        workerWebView?.let { wv ->
            try {
                wv.stopLoading()
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.destroy()
            } catch (_: Throwable) {
            }
        }
        workerWebView = null
    }

    @Command
    fun openLoginSheet(invoke: Invoke) {
        val args = invoke.parseArgs(OpenLoginSheetArgs::class.java)
        val targetUrl = args.url?.trim().orEmpty()
        val initScript = args.initScript.orEmpty()
        if (targetUrl.isEmpty()) {
            invoke.reject("Missing target url")
            return
        }

        activity.runOnUiThread {
            activeLoginDialog?.dismiss()
            activeLoginDialog = null

            val openSheet = {
                applyProxyIfSupported(args.proxyUrl) {
                    showLoginDialog(targetUrl, initScript, invoke)
                }
            }

            if (args.resetSession == true) {
                destroyWorkerWebView()
                val cm = CookieManager.getInstance()
                cm.removeAllCookies {
                    cm.flush()
                    WebStorage.getInstance().deleteAllData()
                    openSheet()
                }
            } else {
                openSheet()
            }
        }
    }

    private fun showLoginDialog(targetUrl: String, initScript: String, invoke: Invoke) {
        val resolved = AtomicBoolean(false)
        var extractedRaw: String? = null
        var loggedOut = false

        val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar)
        activeLoginDialog = dialog

        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#040405"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val header = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0F0F12"))
            setPadding(dp(14), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val titleView = TextView(activity).apply {
            text = "Rule34.xxx · BooruPlane"
            setTextColor(Color.parseColor("#EDEDF0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        val doneButton = Button(activity).apply {
            text = "Готово"
            isAllCaps = false
            setTextColor(Color.parseColor("#070709"))
            setBackgroundColor(Color.parseColor("#E4E4E9"))
            setPadding(dp(14), dp(6), dp(14), dp(6))
            minHeight = dp(36)
            minimumHeight = dp(36)
            setOnClickListener { dialog.dismiss() }
        }

        header.addView(titleView)
        header.addView(doneButton)

        val webView = WebView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        configureWebView(webView)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val host = request?.url?.host ?: return null
                if (isBlockedAdHost(host)) {
                    return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return true
                val host = uri.host?.lowercase().orEmpty()
                val path = uri.path.orEmpty()
                if ("https".equals(uri.scheme, ignoreCase = true) &&
                    (host == "rule34.xxx" || host == "www.rule34.xxx") &&
                    path.startsWith("/__booruplane_auth__/")
                ) {
                    val action = path.removePrefix("/__booruplane_auth__/")
                    when (action) {
                        "extract" -> {
                            val raw = uri.getQueryParameter("raw")?.trim()
                            if (!raw.isNullOrEmpty()) {
                                extractedRaw = raw
                                loggedOut = false
                                doneButton.text = "Готово ✓"
                                doneButton.setBackgroundColor(Color.parseColor("#34D399"))
                            }
                            CookieManager.getInstance().flush()
                        }
                        "sync-cookies", "sync-cookies-quiet" -> {
                            CookieManager.getInstance().flush()
                        }
                        "logged-out" -> {
                            loggedOut = true
                            extractedRaw = null
                            CookieManager.getInstance().flush()
                        }
                        "win-close" -> {
                            dialog.dismiss()
                        }
                    }
                    return true
                }
                return !isLoginNavigationAllowed(uri)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (initScript.isNotEmpty()) {
                    view?.evaluateJavascript(initScript, null)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (initScript.isNotEmpty()) {
                    view?.evaluateJavascript(initScript, null)
                }
                CookieManager.getInstance().flush()
            }
        }

        root.addView(header)
        root.addView(webView)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        dialog.setContentView(root)
        dialog.window?.apply {
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            statusBarColor = Color.parseColor("#0F0F12")
            navigationBarColor = Color.parseColor("#040405")
        }

        dialog.setOnDismissListener {
            if (activeLoginDialog === dialog) {
                activeLoginDialog = null
            }
            val cookies = readRule34CookieString()
            try {
                webView.stopLoading()
                webView.destroy()
            } catch (_: Throwable) {
            }
            if (resolved.compareAndSet(false, true)) {
                val ret = JSObject()
                if (extractedRaw != null) ret.put("extractedRaw", extractedRaw)
                if (cookies != null) ret.put("cookies", cookies)
                ret.put("loggedOut", loggedOut)
                invoke.resolve(ret)
            }
        }

        dialog.show()
        webView.loadUrl(targetUrl)
    }

    @Command
    fun readRule34Cookies(invoke: Invoke) {
        activity.runOnUiThread {
            val ret = JSObject()
            val cookies = readRule34CookieString()
            if (cookies != null) {
                ret.put("cookies", cookies)
            }
            invoke.resolve(ret)
        }
    }

    @Command
    fun clearRule34Session(invoke: Invoke) {
        activity.runOnUiThread {
            destroyWorkerWebView()
            val cm = CookieManager.getInstance()
            cm.removeAllCookies {
                cm.flush()
                WebStorage.getInstance().deleteAllData()
                invoke.resolve(JSObject())
            }
        }
    }

    private fun ensureWorkerWebView(): WebView {
        workerWebView?.let { return it }
        val wv = WebView(activity).apply {
            visibility = View.INVISIBLE
            alpha = 0f
            layoutParams = FrameLayout.LayoutParams(1, 1)
        }
        configureWebView(wv)
        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val host = request?.url?.host ?: return null
                if (isBlockedAdHost(host)) {
                    return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return true
                val host = uri.host?.lowercase().orEmpty()
                val path = uri.path.orEmpty()
                if ("https".equals(uri.scheme, ignoreCase = true) &&
                    (host == "rule34.xxx" || host == "www.rule34.xxx") &&
                    path == "/__booruplane_rpc__/result"
                ) {
                    val data = uri.getQueryParameter("data") ?: ""
                    val cb = workerResultCallback
                    workerResultCallback = null
                    cb?.invoke(data)
                    return true
                }
                return !isLoginNavigationAllowed(uri)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (workerInitScript.isNotEmpty()) {
                    view?.evaluateJavascript(workerInitScript, null)
                }
            }
        }
        (activity.window?.decorView as? ViewGroup)?.addView(wv)
        workerWebView = wv
        return wv
    }

    @Command
    fun runSessionWorker(invoke: Invoke) {
        val args = invoke.parseArgs(SessionWorkerArgs::class.java)
        val targetUrl = args.url?.trim().orEmpty()
        val evalOnly = args.evalOnly == true
        val evalScript = args.evalScript
        val timeoutMs = (args.timeoutMs ?: 16000L).coerceIn(2000L, 45000L)

        if (!evalOnly && targetUrl.isEmpty()) {
            invoke.reject("Missing worker target url")
            return
        }
        if (evalOnly && evalScript.isNullOrBlank()) {
            invoke.reject("Missing worker eval script")
            return
        }

        activity.runOnUiThread {
            applyProxyIfSupported(args.proxyUrl) {
                val wv = if (evalOnly) {
                    val existing = workerWebView
                    if (existing == null) {
                        invoke.reject("Session worker is not initialized")
                        return@applyProxyIfSupported
                    }
                    existing
                } else {
                    workerInitScript = args.initScript.orEmpty()
                    ensureWorkerWebView()
                }

                val resolved = AtomicBoolean(false)
                val timeoutRunnable = Runnable {
                    if (resolved.compareAndSet(false, true)) {
                        workerResultCallback = null
                        destroyWorkerWebView()
                        invoke.reject("Cloudflare требует проверку или превышен таймаут. Нажмите «Войти / Пройти проверку Cloudflare».")
                    }
                }

                workerResultCallback = { rawData ->
                    mainHandler.removeCallbacks(timeoutRunnable)
                    if (resolved.compareAndSet(false, true)) {
                        val cookies = readRule34CookieString()
                        val ret = JSObject()
                        ret.put("rawJson", rawData)
                        if (cookies != null) ret.put("cookies", cookies)
                        invoke.resolve(ret)
                    }
                }

                mainHandler.postDelayed(timeoutRunnable, timeoutMs)

                if (evalOnly && evalScript != null) {
                    wv.evaluateJavascript(evalScript, null)
                } else {
                    wv.loadUrl(targetUrl)
                }
            }
        }
    }

    @Command
    fun saveMediaToGallery(invoke: Invoke) {
        val args = invoke.parseArgs(SaveGalleryArgs::class.java)
        val filePath = args.filePath?.trim().orEmpty()
        val filename = args.filename?.trim().orEmpty().ifEmpty { File(filePath).name }
        val mimeType = args.mimeType?.trim().orEmpty().ifEmpty { "application/octet-stream" }

        val sourceFile = File(filePath)
        if (!sourceFile.exists() || !sourceFile.isFile) {
            invoke.reject("Файл не найден: $filePath")
            return
        }

        val isVideo = mimeType.startsWith("video/")
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val collection = if (isVideo) {
                    MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                } else {
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                }
                val relDir = if (isVideo) {
                    "${Environment.DIRECTORY_MOVIES}/BooruPlane"
                } else {
                    "${Environment.DIRECTORY_PICTURES}/BooruPlane"
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                    put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, relDir)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val resolver = activity.contentResolver
                val itemUri = resolver.insert(collection, values)
                    ?: throw IllegalStateException("MediaStore insert failed")
                try {
                    resolver.openOutputStream(itemUri)?.use { out ->
                        FileInputStream(sourceFile).use { input -> input.copyTo(out) }
                    } ?: throw IllegalStateException("MediaStore output stream unavailable")
                    values.clear()
                    values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                    resolver.update(itemUri, values, null, null)
                } catch (e: Throwable) {
                    resolver.delete(itemUri, null, null)
                    throw e
                }
                val ret = JSObject()
                ret.put("savedLocation", "$relDir/$filename")
                invoke.resolve(ret)
            } else {
                @Suppress("DEPRECATION")
                val baseDir = Environment.getExternalStoragePublicDirectory(
                    if (isVideo) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
                )
                val outDir = File(baseDir, "BooruPlane").apply { mkdirs() }
                val dest = File(outDir, filename)
                FileInputStream(sourceFile).use { input ->
                    FileOutputStream(dest).use { out -> input.copyTo(out) }
                }
                val ret = JSObject()
                ret.put("savedLocation", dest.absolutePath)
                invoke.resolve(ret)
            }
        } catch (e: Throwable) {
            invoke.reject("Не удалось сохранить в Галерею: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    @Command
    fun shareFile(invoke: Invoke) {
        val args = invoke.parseArgs(ShareFileArgs::class.java)
        val filePath = args.filePath?.trim().orEmpty()
        val mimeType = args.mimeType?.trim().orEmpty().ifEmpty { "*/*" }

        val sourceFile = File(filePath)
        if (!sourceFile.exists() || !sourceFile.isFile) {
            invoke.reject("Файл не найден: $filePath")
            return
        }

        activity.runOnUiThread {
            try {
                val shareTarget = if (
                    sourceFile.canonicalPath.startsWith(activity.filesDir.canonicalPath) ||
                    sourceFile.canonicalPath.startsWith(activity.cacheDir.canonicalPath)
                ) {
                    sourceFile
                } else {
                    val shareDir = File(activity.cacheDir, "shared").apply { mkdirs() }
                    val copy = File(shareDir, sourceFile.name)
                    sourceFile.copyTo(copy, overwrite = true)
                    copy
                }
                val uri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.booruplane.fileprovider",
                    shareTarget
                )
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = mimeType
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.startActivity(Intent.createChooser(sendIntent, "Поделиться"))
                invoke.resolve(JSObject())
            } catch (e: Throwable) {
                invoke.reject("Не удалось открыть меню «Поделиться»: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    @Command
    fun setImmersiveMode(invoke: Invoke) {
        val args = invoke.parseArgs(ToggleFlagArgs::class.java)
        val enabled = args.enabled == true
        activity.runOnUiThread {
            try {
                val win = activity.window
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    val lp = win.attributes
                    lp.layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    win.attributes = lp
                }
                val controller = WindowCompat.getInsetsController(win, win.decorView)
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (enabled) {
                    controller.hide(WindowInsetsCompat.Type.systemBars())
                } else {
                    controller.show(WindowInsetsCompat.Type.systemBars())
                }
                invoke.resolve(JSObject())
            } catch (e: Throwable) {
                invoke.reject("Не удалось переключить полноэкранный режим: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    @Command
    fun setVolumeKeyPaging(invoke: Invoke) {
        val args = invoke.parseArgs(ToggleFlagArgs::class.java)
        volumeKeyPagingEnabled = args.enabled == true
        activity.runOnUiThread {
            installWindowCallbackIfNeeded()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun setBackInterceptor(invoke: Invoke) {
        val args = invoke.parseArgs(ToggleFlagArgs::class.java)
        val enabled = args.enabled == true
        activity.runOnUiThread {
            installBackCallbackIfNeeded()
            backPressedCallback.isEnabled = enabled
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun exitApp(invoke: Invoke) {
        invoke.resolve(JSObject())
        activity.runOnUiThread {
            activity.finishAffinity()
        }
    }
}
