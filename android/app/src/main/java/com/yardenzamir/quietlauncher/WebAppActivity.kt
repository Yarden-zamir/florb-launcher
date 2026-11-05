package com.yardenzamir.quietlauncher

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Shows one [WebApp] full screen. Android's WebView keeps cookies and site storage on disk, so a
 * sign-in survives closing the app and restarting the phone.
 *
 * No JavaScript bridge: the page cannot call into the launcher.
 */
class WebAppActivity : AppCompatActivity() {

  private lateinit var app: WebApp
  private lateinit var webView: WebView
  private lateinit var signInBar: TextView
  private lateinit var progress: ProgressBar
  private lateinit var errorView: TextView
  /** Pop-up windows that wait for their first address, which then opens outside. */
  private val popups = mutableListOf<WebView>()
  /** True after a sign-in page. The next app page clears history, so Back does not return to the sign-in form. */
  private var signInStarted = false

  private val back =
    object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() = webView.goBack()
    }

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    app = WebApp.fromIntent(intent)
    setTaskDescription(app)
    WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = false

    signInBar =
      TextView(this).apply {
        setBackgroundColor(Color.parseColor("#1f1e1c"))
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setPadding(dp(16), dp(10), dp(16), dp(10))
        visibility = View.GONE
        contentDescription = getString(R.string.web_app_sign_in_bar_hint)
        setOnClickListener { leaveSignIn() }
      }
    progress =
      ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
        max = 100
        visibility = View.GONE
      }
    webView = WebView(this)
    errorView =
      TextView(this).apply {
        gravity = Gravity.CENTER
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        setPadding(dp(32), dp(32), dp(32), dp(32))
        setBackgroundColor(Color.WHITE)
        setTextColor(Color.parseColor("#1f1e1c"))
        visibility = View.GONE
        setOnClickListener {
          visibility = View.GONE
          webView.reload()
        }
      }

    val content =
      FrameLayout(this).apply {
        addView(webView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(errorView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      }
    val root =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(app.themeColor)
        addView(signInBar, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(progress, LinearLayout.LayoutParams(MATCH_PARENT, dp(3)))
        addView(content, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
      }
    // Android 15+ draws apps edge to edge. Keep the page clear of the status bar, navigation bar and keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars =
        insets.getInsets(
          WindowInsetsCompat.Type.systemBars() or
            WindowInsetsCompat.Type.displayCutout() or
            WindowInsetsCompat.Type.ime()
        )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    setContentView(root)

    configure(webView)
    onBackPressedDispatcher.addCallback(this, back)

    if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
      webView.loadUrl(app.url.toString())
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun configure(view: WebView) {
    CookieManager.getInstance().setAcceptCookie(true)
    view.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      setSupportMultipleWindows(true)
      javaScriptCanOpenWindowsAutomatically = true
    }
    view.webViewClient = AppClient()
    view.webChromeClient = AppChromeClient()
    view.setDownloadListener { url, _, _, _, _ -> openOutside(Uri.parse(url)) }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // Opening the web app again from the launcher keeps the current page.
    setIntent(intent)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    webView.saveState(outState)
  }

  override fun onPause() {
    super.onPause()
    CookieManager.getInstance().flush()
  }

  override fun onDestroy() {
    popups.forEach { it.destroy() }
    popups.clear()
    webView.destroy()
    super.onDestroy()
  }

  private inner class AppClient : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      if (!request.isForMainFrame) {
        return false
      }
      val uri = request.url
      if (app.isAppPage(uri) || app.isSignInPage(uri)) {
        return false
      }
      openOutside(uri)
      return true
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      errorView.visibility = View.GONE
      showAddress(Uri.parse(url))
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
      val uri = Uri.parse(url)
      if (app.isSignInPage(uri)) {
        signInStarted = true
      } else if (signInStarted && app.isAppPage(uri)) {
        signInStarted = false
        view.clearHistory()
      }
      showAddress(uri)
      back.isEnabled = view.canGoBack()
    }

    override fun onPageFinished(view: WebView, url: String) {
      // `clearHistory` takes effect after the page loads.
      back.isEnabled = view.canGoBack()
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) {
        errorView.text = getString(R.string.web_app_load_error, app.label, error.description)
        errorView.visibility = View.VISIBLE
      }
    }
  }

  private inner class AppChromeClient : WebChromeClient() {
    override fun onProgressChanged(view: WebView, newProgress: Int) {
      progress.progress = newProgress
      progress.visibility = if (newProgress < 100) View.VISIBLE else View.GONE
    }

    /**
     * `target="_blank"` links and `window.open` land here. They open outside, in the browser or the
     * matching app. The pop-up gets its address later in some flows (Groceries' pay button sets it
     * after the cart sync), so a hidden WebView waits for it.
     */
    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
      val popup = WebView(this@WebAppActivity)
      popup.webViewClient =
        object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            finish(view, request.url)
            return true
          }

          override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            if (url != "about:blank") {
              finish(view, Uri.parse(url))
            }
          }

          private fun finish(view: WebView, uri: Uri) {
            openOutside(uri)
            popups.remove(view)
            view.post { view.destroy() }
          }
        }
      popups.add(popup)
      (resultMsg.obj as WebView.WebViewTransport).webView = popup
      resultMsg.sendToTarget()
      return true
    }

    override fun onCloseWindow(window: WebView) {
      popups.remove(window)
      window.destroy()
    }
  }

  /** Shows the address bar on sign-in pages, so the person sees the real site before they type a password. */
  private fun showAddress(uri: Uri) {
    if (app.isSignInPage(uri)) {
      signInBar.text = getString(R.string.web_app_sign_in_bar, uri.host, app.label)
      signInBar.visibility = View.VISIBLE
    } else {
      signInBar.visibility = View.GONE
    }
  }

  private fun leaveSignIn() {
    signInStarted = false
    webView.loadUrl(app.url.toString())
  }

  private fun openOutside(uri: Uri) {
    val intent =
      when (uri.scheme?.lowercase()) {
        "intent" -> browsableIntent(uri) ?: return
        "http", "https", "mailto", "tel", "geo", "market" ->
          Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
        null, "javascript", "file", "content", "data", "about", "blob" -> return
        // Other app links, for example the t3-thread link in Groceries.
        else -> Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
      }
    try {
      startActivity(intent)
    } catch (_: ActivityNotFoundException) {
      Toast.makeText(this, getString(R.string.web_app_no_handler, uri.toString()), Toast.LENGTH_LONG).show()
    }
  }

  /**
   * Handles `intent://` links like Chrome does: only browsable activities, no fixed component, and the
   * `browser_fallback_url` when no app matches.
   */
  private fun browsableIntent(uri: Uri): Intent? {
    val parsed =
      try {
        Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
      } catch (_: java.net.URISyntaxException) {
        return null
      }
    parsed.addCategory(Intent.CATEGORY_BROWSABLE)
    parsed.component = null
    parsed.selector = null
    if (parsed.resolveActivity(packageManager) != null) {
      return parsed
    }
    val fallback = parsed.getStringExtra("browser_fallback_url")?.let(Uri::parse)
    return if (fallback?.scheme == "https") {
      Intent(Intent.ACTION_VIEW, fallback).addCategory(Intent.CATEGORY_BROWSABLE)
    } else {
      null
    }
  }

  private fun setTaskDescription(app: WebApp) {
    val description =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ActivityManager.TaskDescription.Builder().setLabel(app.label).setPrimaryColor(app.themeColor).build()
      } else {
        @Suppress("DEPRECATION")
        ActivityManager.TaskDescription(app.label, null, app.themeColor)
      }
    setTaskDescription(description)
    title = app.label
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
