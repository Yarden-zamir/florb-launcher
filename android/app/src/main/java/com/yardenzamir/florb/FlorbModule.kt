package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.yardenzamir.florb.apps.AppPlatform
import com.yardenzamir.florb.apps.HomeRole
import com.yardenzamir.florb.specs.NativeFlorbSpec
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import org.json.JSONArray
import org.json.JSONObject

/** JavaScript side: `specs/NativeFlorb.ts`. */
class FlorbModule(context: ReactApplicationContext) : NativeFlorbSpec(context) {

  override fun getName(): String = NAME

  private val launcher: MainActivity?
    get() = MainActivity.current

  override fun readConfig(): WritableMap {
    val snapshot = LayoutStore.owner(reactApplicationContext).snapshot()
    return Arguments.createMap().apply {
      putDouble("generation", snapshot.generation.toDouble())
      putString("json", snapshot.json)
    }
  }

  override fun getFocus(): String = Focus.state(reactApplicationContext).pageJson(System.currentTimeMillis()).toString()

  override fun setConfig(json: String, baseGeneration: Double, replaces: String, promise: Promise) {
    val reason = if (replaces.isEmpty()) null else LayoutCopies.Reason.of(replaces)
    // The owner refuses the write when a page wrote since JavaScript read the layout (README R88).
    writeLayout(promise, { owner -> reason?.let { owner.prepareCopy(it, base = baseGeneration.toLong(), next = json) } }) { owner ->
      when (val outcome = owner.commit(LayoutOwner.How.Layout, base = baseGeneration.toLong(), notify = false, replaces = reason) { json }) {
        is LayoutOwner.Outcome.Stored -> JSONObject().put("outcome", "stored").put("generation", outcome.generation)
        is LayoutOwner.Outcome.Changed -> JSONObject().put("outcome", "changed").put("generation", outcome.generation)
        is LayoutOwner.Outcome.Refused -> JSONObject().put("outcome", "refused").put("message", outcome.message)
        else -> throw IllegalStateException("Unexpected outcome $outcome")
      }.toString()
    }
  }

  /**
   * One write of the layout for JavaScript. [write] runs on the UI thread, like every write of the layout (README R88): the
   * write and the views change in one step, and no page write comes between. The disk work waits on another thread:
   * [prepare], for the copy, before it, and the write itself before JavaScript hears of the success.
   */
  private fun writeLayout(promise: Promise, prepare: (LayoutOwner) -> Unit, write: (LayoutOwner) -> String) =
    offThread(promise, layoutWrites) {
      val owner = LayoutStore.owner(reactApplicationContext)
      // Here, so the UI thread finds it done.
      owner.awaitUpdateCopy()
      prepare(owner)
      val task =
        FutureTask {
          val before = owner.committed
          write(owner) to owner.committed.takeIf { it != before }
        }
      UiThreadUtil.runOnUiThread(task)
      val (answer, written) =
        try {
          task.get()
        } catch (error: ExecutionException) {
          throw error.cause as? Exception ?: error
        }
      written?.let(owner::flush)
      answer
    }

  override fun listLayoutCopies(promise: Promise) = offThread(promise) { LayoutStore.owner(reactApplicationContext).earlierLayouts().toString() }

  override fun readLayoutCopy(id: String, promise: Promise) = offThread(promise) { LayoutStore.owner(reactApplicationContext).copies.read(id) }

  override fun shareLayout(id: String, promise: Promise) =
    offThread(promise) {
      val owner = LayoutStore.owner(reactApplicationContext)
      LayoutShare.start(reactApplicationContext, if (id.isEmpty()) owner.snapshot().json else owner.copies.read(id))
    }

  override fun pickLayoutFile(promise: Promise) {
    val activity = reactApplicationContext.currentActivity ?: return promise.reject("florb", "The settings are not open")
    askActivity(activity, LayoutFile.picker(), FILE_REQUEST, promise) { _, data ->
      val uri = data?.data
      if (uri == null) promise.resolve("") else offThread(promise) { LayoutFile.read(reactApplicationContext, uri) }
    }
  }

  // The void methods run on React Native's module thread and answer nothing: a throw there ends the Home process, so
  // each one is guarded (README R79). JavaScript checks its values first (src/store.ts), so a failure is a Florb bug.

  override fun openSettings() =
    Guard.run("openSettings") {
      reactApplicationContext.startActivity(Intent(reactApplicationContext, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openSearchSettings() =
    Guard.run("openSearchSettings") {
      reactApplicationContext.startActivity(
        Intent(reactApplicationContext, MainActivity::class.java).putExtra(MainActivity.EXTRA_SEARCH_SETTINGS, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

  override fun setLauncherApps(json: String) =
    Guard.run("setLauncherApps") {
      LauncherAppList.update(reactApplicationContext, json)
      onUiThread("appsChanged") { launcher?.appsChanged() }
    }

  // --- Apps (the package apps) -------------------------------------------------------------------------------------

  private val apps: AppPlatform by lazy {
    AppPlatform.get(context).also { it.listen { reactApplicationContext.emitDeviceEvent("florbAppsChanged") } }
  }

  override fun installedApps(promise: Promise) =
    apps.read { result ->
      promise.settle(
        result.map { list ->
          ProfileApps.forJavaScript(list) { app -> apps.iconFile(app)?.let { Uri.fromFile(it).toString() }.orEmpty() }.toString()
        }
      )
    }

  override fun uninstalledApps(names: String, promise: Promise) {
    val list = JSONArray(names)
    apps.uninstalled(list.strings()) { gone -> promise.settle(gone.map { JSONArray(it).toString() }) }
  }

  private fun Promise.settle(result: Result<Any?>) = result.fold(::resolve) { reject("florb", it.message ?: it.toString(), it) }

  override fun isDefaultHome(promise: Promise) = offThread(promise) { HomeRole.held(reactApplicationContext) }

  override fun requestDefaultHome(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    val dialog = HomeRole.request(reactApplicationContext)
    if (activity == null || dialog == null) {
      openHomeSettings()
      promise.resolve(false)
      return
    }
    askActivity(activity, dialog, HOME_REQUEST, promise) { _, _ -> promise.resolve(HomeRole.held(reactApplicationContext)) }
  }

  /** Starts [intent] for a result, and gives its result code and data to [answer]. Rejects when no app takes it. */
  private fun askActivity(activity: Activity, intent: Intent, request: Int, promise: Promise, answer: (Int, Intent?) -> Unit) {
    val listener =
      object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
          if (requestCode != request) return
          reactApplicationContext.removeActivityEventListener(this)
          answer(resultCode, data)
        }
      }
    reactApplicationContext.addActivityEventListener(listener)
    UiThreadUtil.runOnUiThread {
      try {
        activity.startActivityForResult(intent, request)
      } catch (error: Exception) {
        reactApplicationContext.removeActivityEventListener(listener)
        promise.reject("florb", error.message ?: error.toString(), error)
      }
    }
  }

  override fun openHomeSettings() = Guard.run("openHomeSettings") { HomeRole.openSettings(reactApplicationContext) }

  override fun changeLauncherData(json: String, promise: Promise) =
    writeLayout(promise, { owner -> owner.prepareCopy(LayoutCopies.Reason.GONE) }) { LayoutStore.changeLauncherData(reactApplicationContext, JSONObject(json)) }

  override fun showPage(x: Double, y: Double) = onUiThread("showPage") { launcher?.showPage(x.toInt(), y.toInt()) }

  override fun pickElements(paneId: String) = onUiThread("pickElements") { launcher?.pickElements(paneId) }

  override fun openAddSite(url: String) =
    Guard.run("openAddSite") {
      val address = url.takeIf { it.isNotEmpty() }
      require(address == null || BridgeMessages.isHttpsAddress(address)) { "The address is not an https address" }
      reactApplicationContext.startActivity(SheetActivity.intent(reactApplicationContext, SheetActivity.Mode.ADD_SITE, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openFlorbActions() =
    Guard.run("openFlorbActions") {
      reactApplicationContext.startActivity(SheetActivity.intent(reactApplicationContext, SheetActivity.Mode.ACTIONS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openSignIn(server: String) = onUiThread("openSignIn") { SignInActivity.open(reactApplicationContext, server) }

  override fun readSyncSettings(promise: Promise) = offThread(promise) { SyncSettings.read(reactApplicationContext) }

  override fun writeSyncSettings(json: String, promise: Promise) = offThread(promise, syncWrites) { SyncSettings.write(reactApplicationContext, json) }

  private fun onUiThread(label: String, block: () -> Unit) {
    UiThreadUtil.runOnUiThread(Guard.runnable(label, block))
  }

  /** Runs work off the JavaScript thread: rendering a pack for every app, or checking a bundle, takes a moment. */
  private fun offThread(promise: Promise, on: Executor = executor, work: () -> Any?) {
    on.execute {
      try {
        // React Native cannot send a Unit: it would refuse the answer of work that returns nothing.
        promise.resolve(work().takeIf { it != Unit })
      } catch (error: Exception) {
        promise.reject("florb", error.message ?: error.toString(), error)
      }
    }
  }

  // --- Icon packs (IconPacks.kt) ---------------------------------------------------------------------------------

  override fun listIconPacks(promise: Promise) = offThread(promise) { IconPacks.list(reactApplicationContext).toString() }

  override fun saveIconPack(json: String, promise: Promise) = offThread(promise) { IconPacks.save(reactApplicationContext, json) }

  override fun removeIconPack(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.remove(reactApplicationContext, packId) }

  override fun widgetReport(promise: Promise) {
    // The widget host belongs to the UI thread; the report itself reads Android's lists off it.
    UiThreadUtil.runOnUiThread {
      val widgets = launcher?.widgetReporter()
      offThread(promise) { widgets?.report()?.toString() ?: "" }
    }
  }

  override fun readDiagnostics(afterSeq: Double, promise: Promise) =
    offThread(promise) { Diagnostics.after(afterSeq.toLong()).toString() }

  override fun loadIconPack(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.load(reactApplicationContext, packId).toString() }

  override fun listPackIcons(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.names(reactApplicationContext, packId).toString() }

  override fun renderPackIcon(packId: String, name: String, promise: Promise) =
    offThread(promise) { IconPacks.render(reactApplicationContext, packId, name) }

  // --- Signed bundles of the launcher pages (LauncherBundles.kt, README R39) ---------------------------------------

  override fun installLauncherBundle(address: String, text: String, promise: Promise) =
    offThread(promise, bundleChanges) {
      LauncherBundles.install(reactApplicationContext, address, text).toString().also { swapWhenHidden() }
    }

  override fun clearLauncherBundle(promise: Promise) =
    offThread(promise, bundleChanges) { LauncherBundles.clear(reactApplicationContext).toString().also { swapWhenHidden() } }

  override fun launcherBundleStatus(promise: Promise) = offThread(promise) { LauncherBundles.status(reactApplicationContext).toString() }

  private fun swapWhenHidden() = onUiThread("swapBundleIfHidden") { MainActivity.current?.swapBundleIfHidden() }

  companion object {
    const val NAME = "Florb"
    private val executor = Executors.newFixedThreadPool(3)
    /** The writes of the layout, in order. They never wait for a pack that renders. */
    private val layoutWrites = Executors.newSingleThreadExecutor()
    /** In order, so an older text never replaces a newer one. */
    private val syncWrites = Executors.newSingleThreadExecutor()
    /** Installs and clears of the launcher pages, in the order of the calls. */
    private val bundleChanges = Executors.newSingleThreadExecutor()
    /** Clear of the request codes of the Android widgets (AppWidgets.kt). */
    private const val HOME_REQUEST = 7301
    private const val FILE_REQUEST = 7302
  }
}

/** Opens the notification shade. The public API has no call for this; launchers use the status bar service. */
@SuppressLint("WrongConstant")
fun expandNotifications(context: Context) {
  try {
    val service = context.getSystemService("statusbar")
    service.javaClass.getMethod("expandNotificationsPanel").invoke(service)
  } catch (_: ReflectiveOperationException) {
    // Not available on this Android build: the swipe does nothing.
  }
}

class FlorbPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == FlorbModule.NAME) FlorbModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      FlorbModule.NAME to
        ReactModuleInfo(
          name = FlorbModule.NAME,
          className = FlorbModule.NAME,
          canOverrideExistingModule = false,
          needsEagerInit = false,
          isCxxModule = false,
          isTurboModule = true,
        )
    )
  }
}
