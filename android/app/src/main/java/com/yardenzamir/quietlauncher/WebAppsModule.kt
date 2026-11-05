package com.yardenzamir.quietlauncher

import android.content.Intent
import android.net.Uri
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.yardenzamir.quietlauncher.specs.NativeWebAppsSpec

/** JavaScript side: `specs/NativeWebApps.ts`. */
class WebAppsModule(context: ReactApplicationContext) : NativeWebAppsSpec(context) {

  override fun getName(): String = NAME

  override fun open(app: ReadableMap, promise: Promise) {
    val webApp =
      try {
        WebApp.create(
          id = app.getString("id").orEmpty(),
          label = app.getString("label").orEmpty(),
          url = app.getString("url").orEmpty(),
          appHosts = app.getArray("appHosts")?.toArrayList()?.map { it.toString() }.orEmpty(),
          signInHosts = app.getArray("signInHosts")?.toArrayList()?.map { it.toString() }.orEmpty(),
          themeColor = app.getString("themeColor").orEmpty(),
        )
      } catch (error: IllegalArgumentException) {
        promise.reject("E_WEB_APP", error.message, error)
        return
      }
    // One Android task per web app: it shows in Recents under its own name, and opening it again
    // returns to the same page instead of a new copy.
    val intent =
      Intent(reactApplicationContext, WebAppActivity::class.java)
        .setData(Uri.parse("quietlauncher-webapp://${webApp.id}"))
        .putExtras(webApp.toBundle())
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NEW_DOCUMENT)
    reactApplicationContext.startActivity(intent)
    promise.resolve(null)
  }

  companion object {
    const val NAME = "WebApps"
  }
}

class WebAppsPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == WebAppsModule.NAME) WebAppsModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      WebAppsModule.NAME to
        ReactModuleInfo(
          name = WebAppsModule.NAME,
          className = WebAppsModule.NAME,
          canOverrideExistingModule = false,
          needsEagerInit = false,
          isCxxModule = false,
          isTurboModule = true,
        )
    )
  }
}
