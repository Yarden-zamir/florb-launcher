package com.yardenzamir.quietlauncher

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import androidx.activity.OnBackPressedCallback
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

/**
 * The launcher. Its content is a native [LauncherPager]: the [SitePage]s on the left, and the React Native Home
 * screen on the right. Home is the first page that shows.
 */
class MainActivity : ReactActivity() {

  private var pager: LauncherPager? = null
  private val sitePages = mutableListOf<SitePageView>()

  /** On a site page, Back goes back in the site, then to Home. On Home, React Native handles Back. */
  private val siteBack =
    object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        val current = pager ?: return
        val site = sitePages.getOrNull(current.currentPage)
        if (site == null || !site.goBack()) {
          current.showPage(homePage, animate = true)
        }
      }
    }

  private val homePage: Int
    get() = SitePage.ALL.size

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "QuietLauncher"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Added after React Native's own callback, so it runs first while it is enabled.
    onBackPressedDispatcher.addCallback(this, siteBack)
  }

  /** React Native sets its root view as the content. Put it in the pager as the Home page instead. */
  override fun setContentView(view: View) {
    pager?.let { existing ->
      // React Native set a new root view: swap the Home page, keep the site pages and their sessions.
      existing.removeViewAt(homePage)
      existing.addView(view, homePage)
      return
    }
    val launcher = LauncherPager(this, ::onPageChanged)
    for (page in SitePage.ALL) {
      val site = SitePageView(this, page)
      sitePages.add(site)
      launcher.addView(site)
    }
    launcher.addView(view)
    pager = launcher
    super.setContentView(launcher)
    launcher.showPage(homePage, animate = false)
    onPageChanged(homePage)
  }

  private fun onPageChanged(page: Int) {
    siteBack.isEnabled = page < homePage
    val onHome = page == homePage
    val night =
      (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    WindowCompat.getInsetsController(window, window.decorView).apply {
      // Site pages have a dark theme colour behind the bars, so their icons are light.
      isAppearanceLightStatusBars = onHome && !night
      isAppearanceLightNavigationBars = onHome && !night
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    pager?.let { onPageChanged(it.currentPage) }
  }

  /** The Home button opens the launcher again: show Home, and tell JavaScript so it clears the search. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (intent.hasCategory(Intent.CATEGORY_HOME)) {
      // Slide only while the launcher is on screen; coming back from another app shows Home at once.
      val visible = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
      pager?.showPage(homePage, animate = visible)
      (application as ReactApplication)
          .reactHost
          ?.currentReactContext
          ?.emitDeviceEvent("quietLauncherHomePressed", null)
    }
  }

  override fun onPause() {
    // A drag that an app switch or the screen turning off interrupts must not stay between two pages.
    pager?.settleNow()
    sitePages.forEach { it.flushCookies() }
    super.onPause()
  }

  override fun onDestroy() {
    sitePages.forEach { it.destroy() }
    sitePages.clear()
    pager = null
    super.onDestroy()
  }
}
