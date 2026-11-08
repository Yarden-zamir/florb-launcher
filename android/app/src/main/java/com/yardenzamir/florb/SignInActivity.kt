package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.app.Activity
import android.net.Uri
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Remote control sign-in (src/remote/runtime.ts). Loads the `/signed-in` page of the sync server. Cloudflare Access
 * sends the WebView through its login first. When the page loads, the Access cookie of the server is in the shared
 * WebView cookie store, which React Native's fetch also uses, and this screen closes.
 */
class SignInActivity : Activity() {

  private lateinit var webView: WebView

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val target = intent.getStringExtra(EXTRA_URL)?.let(Uri::parse)
    if (target == null || target.host.isNullOrEmpty()) {
      finish()
      return
    }
    webView = WebView(this)
    // Android draws edge to edge. Keep the page clear of the bars and the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      insets
    }
    CookieManager.getInstance().setAcceptCookie(true)
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
    }
    webView.webViewClient =
      object : WebViewClient() {
        // Every step of the login (Access, GitHub, the email code) stays in this WebView.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = false

        override fun onPageFinished(view: WebView, url: String) {
          val page = Uri.parse(url)
          if (page.host == target.host && page.path == target.path) {
            CookieManager.getInstance().flush()
            view.postDelayed({ finish() }, CLOSE_DELAY_MS)
          }
        }

        /** Without its renderer the page shows nothing: the screen closes, and Home stays (README R79). */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
          finish()
          return true
        }
      }
    setContentView(webView)
    webView.loadUrl(target.toString())
  }

  @Deprecated("Activity.onBackPressed is deprecated; this screen has no other back handling.")
  override fun onBackPressed() {
    if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
  }

  override fun onDestroy() {
    if (::webView.isInitialized) webView.destroy()
    super.onDestroy()
  }

  companion object {
    const val EXTRA_URL = "url"
    private const val CLOSE_DELAY_MS = 900L
  }
}
