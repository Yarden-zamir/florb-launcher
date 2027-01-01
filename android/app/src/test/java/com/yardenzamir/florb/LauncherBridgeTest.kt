package com.yardenzamir.florb

import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The checks of every bridge message. The same examples as __tests__/protocol.test.ts. */
class LauncherBridgeTest {
  private fun refusal(text: String): Refused = assertThrows(Refused::class.java) { BridgeMessages.parse(text) }

  @Test
  fun `reads the requests that the launcher pages send`() {
    assertEquals(Request.Hello(1), BridgeMessages.parse("""{"id":1,"type":"hello"}"""))
    assertEquals(
      Request.Launch(2, "com.android.chrome", BridgeMessages.Bounds(1.0, 2.5, 48.0, 48.0)),
      BridgeMessages.parse("""{"id":2,"type":"launch","packageName":"com.android.chrome","bounds":{"x":1,"y":2.5,"width":48,"height":48}}"""),
    )
    assertEquals(Request.HoldPager(3, true), BridgeMessages.parse("""{"id":3,"type":"holdPager","hold":true}"""))
    assertEquals(Request.Haptic(4, "drop"), BridgeMessages.parse("""{"id":4,"type":"haptic","kind":"drop"}"""))
    val write = BridgeMessages.parse("""{"id":5,"type":"setData","key":"pane:home","value":{"items":[]}}""") as Request.SetData
    assertEquals("pane:home", write.key)
    assertTrue(write.value is JSONObject)
    assertNull((BridgeMessages.parse("""{"id":6,"type":"setData","key":"dock","value":null}""") as Request.SetData).value)
    assertEquals(Request.ShowPane(7, -1, 2), BridgeMessages.parse("""{"id":7,"type":"showPane","x":-1,"y":2}"""))
    assertEquals(Request.OpenUsageAccess(8), BridgeMessages.parse("""{"id":8,"type":"openUsageAccess"}"""))
    assertEquals(Request.OpenHomeSettings(9), BridgeMessages.parse("""{"id":9,"type":"openHomeSettings"}"""))
    assertEquals(Request.Notifications(9, "com.whatsapp"), BridgeMessages.parse("""{"id":9,"type":"notifications","packageName":"com.whatsapp"}"""))
    assertEquals(Request.DismissNotification(10, "0|com.whatsapp|1|null|10123"), BridgeMessages.parse("""{"id":10,"type":"dismissNotification","key":"0|com.whatsapp|1|null|10123"}"""))
    assertEquals(Request.OpenNotificationAccess(11), BridgeMessages.parse("""{"id":11,"type":"openNotificationAccess"}"""))
    assertEquals(Request.CarryToHome(12, "com.whatsapp"), BridgeMessages.parse("""{"id":12,"type":"carryToHome","packageName":"com.whatsapp"}"""))
    assertEquals(Request.ClaimPress(13), BridgeMessages.parse("""{"id":13,"type":"claimPress"}"""))
    assertNull(runCatching { BridgeMessages.parse("""{"id":14,"type":"carryToHome","packageName":"not a package"}""") }.getOrNull())
  }

  @Test
  fun `refuses unknown types, wrong field types and names that are not package names`() {
    assertNull(refusal("""{"type":"hello"}""").id)
    assertNull(refusal("""not json""").id)
    assertNull(refusal("""{"id":1.5,"type":"hello"}""").id)
    assertEquals(7, refusal("""{"id":7,"type":"evaluate","code":"x"}""").id)
    refusal("""{"id":1,"type":"launch","packageName":"../../etc"}""")
    refusal("""{"id":1,"type":"launch","packageName":"intent://x"}""")
    refusal("""{"id":1,"type":"launch","packageName":"com.a","bounds":{"x":"1","y":0,"width":1,"height":1}}""")
    refusal("""{"id":1,"type":"holdPager","hold":"yes"}""")
    refusal("""{"id":1,"type":"haptic","kind":"buzz"}""")
    refusal("""{"id":1,"type":"showPane","x":0.5,"y":0}""")
    refusal("""{"id":1,"type":"showPane","x":0,"y":1001}""")
    refusal("""{"id":1,"type":"showPane","x":"0","y":0}""")
    refusal("""{"id":1,"type":"setData","key":""}""")
    refusal("""{"id":1,"type":"setData","key":"${"k".repeat(101)}","value":1}""")
    refusal("""{"id":1,"type":"openNotification","key":""}""")
    refusal("""{"id":1,"type":"dismissNotification","key":"${"k".repeat(BridgeMessages.NOTIFICATION_KEY_LIMIT + 1)}"}""")
    refusal("""{"id":1,"type":"notifications","packageName":"not a package"}""")
    refusal("x".repeat(BridgeMessages.MESSAGE_LIMIT + 1))
  }

  @Test
  fun `reads the search messages and refuses bad provider items`() {
    assertEquals(Request.WebSearch(1, "pizza near me"), BridgeMessages.parse("""{"id":1,"type":"webSearch","query":"pizza near me"}"""))
    assertEquals(Request.SearchProvider(2, "Groceries"), BridgeMessages.parse("""{"id":2,"type":"searchProvider","name":"Groceries"}"""))
    assertEquals(Request.OpenProviderItem(3, "groceries", "milk"), BridgeMessages.parse("""{"id":3,"type":"openProviderItem","paneId":"groceries","itemId":"milk"}"""))
    assertEquals(
      Request.SearchResults(4, 7, listOf(BridgeMessages.ProviderItem("milk", "Milk", "2 left"), BridgeMessages.ProviderItem("eggs", "Eggs", null))),
      BridgeMessages.parse("""{"id":4,"type":"searchResults","queryId":7,"items":[{"id":"milk","title":"Milk","subtitle":"2 left"},{"id":"eggs","title":"Eggs"}]}"""),
    )
    refusal("""{"id":1,"type":"webSearch","query":""}""")
    refusal("""{"id":1,"type":"webSearch","query":"${"q".repeat(BridgeMessages.QUERY_LIMIT + 1)}"}""")
    refusal("""{"id":1,"type":"searchProvider","name":"${"n".repeat(BridgeMessages.PROVIDER_NAME_LIMIT + 1)}"}""")
    refusal("""{"id":1,"type":"searchResults","queryId":"7","items":[]}""")
    refusal("""{"id":1,"type":"searchResults","queryId":7,"items":[{"id":"a","title":""}]}""")
    refusal("""{"id":1,"type":"searchResults","queryId":7,"items":[{"id":"a","title":"A"},{"id":"a","title":"B"}]}""")
    refusal("""{"id":1,"type":"searchResults","queryId":7,"items":[${List(BridgeMessages.PROVIDER_ITEMS + 1) { i -> """{"id":"$i","title":"T"}""" }.joinToString(",")}]}""")
    // Contacts, all shortcuts and provider searches are for the bundled pages only.
    assertTrue(BridgeMessages.parse("""{"id":1,"type":"searchContacts","query":"da"}""") is Request.Bundled)
    assertTrue(BridgeMessages.parse("""{"id":1,"type":"allShortcuts"}""") is Request.Bundled)
    assertTrue(BridgeMessages.parse("""{"id":1,"type":"searchProvider","name":"G"}""") !is Request.Bundled)
  }

  @Test
  fun `takes a diagnostic line from the bundled pages only, within the line limit`() {
    val line = BridgeMessages.parse("""{"id":1,"type":"diagnostic","text":"repaired 1 of 9 icons"}""")
    assertEquals(Request.Diagnostic(1, "repaired 1 of 9 icons"), line)
    assertTrue(line is Request.Bundled)
    refusal("""{"id":1,"type":"diagnostic","text":"${"x".repeat(Diagnostics.TEXT_LIMIT + 1)}"}""")
  }

  @Test
  fun `a tap that looks something up runs off the UI thread`() {
    for (text in listOf(
      """{"id":1,"type":"openContact","key":"0r1"}""",
      """{"id":1,"type":"openEvent","eventId":7,"begin":0,"end":0}""",
      """{"id":1,"type":"startShortcut","packageName":"com.a.b","shortcutId":"s"}""",
    )) assertTrue(text, BridgeMessages.parse(text) is Request.PhoneOpen)
  }

  @Test
  fun `reads contact details, events, quick actions and settings pages, and refuses what does not fit`() {
    assertEquals(
      Request.OpenContact(1, "0r1", ContactDetails.Target(ContactDetails.Ref(ContactDetails.Kind.PHONE, "Mobile", 1), ContactDetails.Action.MESSAGE)),
      BridgeMessages.parse("""{"id":1,"type":"openContact","key":"0r1","detail":{"kind":"phone","label":"Mobile","index":1},"action":"message"}"""),
    )
    assertEquals(Request.OpenContact(1, "0r1"), BridgeMessages.parse("""{"id":1,"type":"openContact","key":"0r1"}"""))
    refusal("""{"id":1,"type":"openContact","key":"0r1","detail":{"kind":"email","label":"Home","index":0},"action":"call"}""")
    refusal("""{"id":1,"type":"openContact","key":"0r1","detail":{"kind":"fax","label":"Home","index":0},"action":"call"}""")
    refusal("""{"id":1,"type":"openContact","key":"0r1","detail":{"kind":"phone","label":"Home","index":-1},"action":"call"}""")
    refusal("""{"id":1,"type":"openContact","key":"0r1","detail":{"kind":"phone","label":"Home","index":0}}""")
    assertEquals(Request.OpenEvent(2, 7, 1_700_000_000_000, 1_700_003_600_000), BridgeMessages.parse("""{"id":2,"type":"openEvent","eventId":7,"begin":1700000000000,"end":1700003600000}"""))
    refusal("""{"id":2,"type":"openEvent","eventId":-1,"begin":0,"end":0}""")
    refusal("""{"id":2,"type":"openEvent","eventId":1.5,"begin":0,"end":0}""")
    assertEquals(Request.QuickAction(3, SearchRules.QuickAction.CALL, "054-123-4567"), BridgeMessages.parse("""{"id":3,"type":"quickAction","action":"call","value":"054-123-4567"}"""))
    refusal("""{"id":3,"type":"quickAction","action":"call","value":"tel:054"}""")
    refusal("""{"id":3,"type":"quickAction","action":"browse","value":"intent://x"}""")
    refusal("""{"id":3,"type":"quickAction","action":"launch","value":"x"}""")
    assertEquals(Request.OpenSystemSettings(4, SearchRules.SettingsPage.WIFI), BridgeMessages.parse("""{"id":4,"type":"openSystemSettings","page":"wifi"}"""))
    refusal("""{"id":4,"type":"openSystemSettings","page":"android.settings.WIFI_SETTINGS"}""")
    assertEquals(Request.RequestPermission(5, BridgeMessages.Permission.CALENDAR), BridgeMessages.parse("""{"id":5,"type":"requestPermission","permission":"calendar"}"""))
    refusal("""{"id":5,"type":"requestPermission","permission":"camera"}""")
    // All of them hold or act on private data: only the bundled pages.
    for (text in listOf(
      """{"id":1,"type":"searchEvents","query":"x"}""",
      """{"id":1,"type":"openEvent","eventId":7,"begin":0,"end":0}""",
      """{"id":1,"type":"quickAction","action":"maps","value":"x"}""",
      """{"id":1,"type":"openSystemSettings","page":"wifi"}""",
      """{"id":1,"type":"requestPermission","permission":"contacts"}""",
    )) assertTrue(text, BridgeMessages.parse(text) is Request.Bundled)
  }

  @Test
  fun `keeps the stored data of an origin within its limits`() {
    val write = { key: String, value: Any? -> Request.SetData(1, key, value) }
    val first = BridgeMessages.applyWrite(null, write("dock", "a.b"), origins = 0)
    assertEquals("a.b", first.get("dock"))
    assertEquals(0, BridgeMessages.applyWrite(first, write("dock", null), origins = 1).length())
    assertThrows(Refused::class.java) { BridgeMessages.applyWrite(null, write("dock", "a.b"), origins = BridgeMessages.ORIGINS_LIMIT) }
    assertThrows(Refused::class.java) { BridgeMessages.applyWrite(first, write("big", "x".repeat(BridgeMessages.DATA_WRITE_LIMIT)), origins = 1) }
    assertEquals("a.b", first.get("dock"))
  }

  @Test
  fun `finds the keys that changed`() {
    val before = JSONObject("""{"a":1,"b":"x","c":[1]}""")
    val after = JSONObject("""{"a":1,"b":"y","d":true}""")
    val changed = BridgeMessages.changedKeys(before, after)
    assertEquals(setOf("b", "c", "d"), changed.keys)
    assertEquals(JSONObject.NULL, changed["c"])
  }

  @Test
  fun `gives icon files an address on the launcher origin, and nothing else of the app's files`() {
    val app = "/data/user/0/com.yardenzamir.florb/files/app-icons"
    val pack = "/data/user/0/com.yardenzamir.florb/files/icon-cache"
    assertEquals(
      "https://appassets.androidplatform.net/icons/app/com.android.chrome-1a2b.png",
      LauncherAssets.iconAddress("file://$app/com.android.chrome-1a2b.png", app, pack),
    )
    assertEquals(
      "https://appassets.androidplatform.net/icons/pack/florb-neo-1/icon-a%252Fb.png",
      LauncherAssets.iconAddress("file://$pack/florb-neo-1/icon-a%252Fb.png", app, pack),
    )
    assertEquals("", LauncherAssets.iconAddress("file://$app/../../shared_prefs/florb.xml", app, pack))
    assertEquals("", LauncherAssets.iconAddress("file:///data/user/0/com.yardenzamir.florb/files/icon-packs/x.json", app, pack))
    assertEquals("", LauncherAssets.iconAddress("https://example.com/x.png", app, pack))
  }

  @Test
  fun `reads provider icons and addresses, and link tiles, and refuses what is not https`() {
    assertEquals(
      Request.SearchProvider(1, "Groceries", "https://groceries.example/icon.png"),
      BridgeMessages.parse("""{"id":1,"type":"searchProvider","name":"Groceries","icon":"https://groceries.example/icon.png"}"""),
    )
    assertEquals(
      Request.SearchResults(2, 7, listOf(BridgeMessages.ProviderItem("milk", "Milk", null, "https://g.example/m.png", "https://g.example/list#milk"))),
      BridgeMessages.parse("""{"id":2,"type":"searchResults","queryId":7,"items":[{"id":"milk","title":"Milk","icon":"https://g.example/m.png","url":"https://g.example/list#milk"}]}"""),
    )
    refusal("""{"id":1,"type":"searchProvider","name":"G","icon":"http://g.example/i.png"}""")
    refusal("""{"id":1,"type":"searchResults","queryId":7,"items":[{"id":"a","title":"A","url":"javascript:alert(1)"}]}""")
    refusal("""{"id":1,"type":"searchResults","queryId":7,"items":[{"id":"a","title":"A","icon":"content://contacts/1"}]}""")
    assertEquals(Request.OpenLinkTile(3, "link-1"), BridgeMessages.parse("""{"id":3,"type":"openLinkTile","itemId":"link-1"}"""))
    refusal("""{"id":3,"type":"openLinkTile","itemId":""}""")
    // A link tile holds an address of the layout: only the bundled grids have that data.
    assertTrue(BridgeMessages.parse("""{"id":3,"type":"openLinkTile","itemId":"link-1"}""") is Request.Bundled)
  }

  @Test
  fun `checks https addresses like protocol ts`() {
    for (good in listOf("https://example.com", "https://example.com/a?b=c#d", "https://xn--e1a.example/путь")) assertTrue(good, BridgeMessages.isHttpsAddress(good))
    for (bad in listOf("http://example.com", "https://", "https:///path", "https://user@example.com/", "https://exa mple.com", "javascript:x", "https://e.com/${"a".repeat(BridgeMessages.ADDRESS_LIMIT)}")) {
      assertTrue(bad, !BridgeMessages.isHttpsAddress(bad))
    }
  }

  @Test
  fun `finds the address of a link tile on the grid, in its folders and in the dock, and nothing else`() {
    val data =
      JSONObject(
        """{"pane:home":{"items":[
          {"id":"l1","col":0,"row":0,"w":1,"h":1,"tile":{"kind":"link","url":"https://example.com/x","label":"X"}},
          {"id":"a1","col":1,"row":0,"w":1,"h":1,"tile":{"kind":"app","packageName":"com.a.b"}},
          {"id":"l2","col":2,"row":0,"w":1,"h":1,"tile":{"kind":"link","url":"intent://x","label":"Y"}},
          {"id":"f1","col":3,"row":0,"w":1,"h":1,"tile":{"kind":"folder","name":"F","overflow":"preview","tiles":[
            {"id":"l3","tile":{"kind":"link","url":"https://example.com/folder","label":"Z"}}]}}]},
         "dock":[{"id":"l4","tile":{"kind":"link","url":"https://example.com/dock","label":"D"}}]}"""
      )
    assertEquals("https://example.com/x", BridgeMessages.linkTileAddress(data, null, "home", "l1"))
    assertNull(BridgeMessages.linkTileAddress(data, null, "home", "a1"))
    assertNull(BridgeMessages.linkTileAddress(data, null, "home", "l2"))
    assertNull(BridgeMessages.linkTileAddress(data, null, "second", "l1"))
    assertEquals("https://example.com/folder", BridgeMessages.linkTileAddress(data, null, "home", "l3"))
    assertEquals("https://example.com/dock", BridgeMessages.linkTileAddress(data, null, "second", "l4"))
    assertNull(BridgeMessages.linkTileAddress(data, null, "second", "l3"))
    assertNull(BridgeMessages.linkTileAddress(null, null, "home", "l1"))
  }

  @Test
  fun `finds a link tile in the dock and the swaps of the focus mode that is on, not in another mode`() {
    fun link(name: String) = """{"kind":"link","url":"https://example.com/$name","label":"L"}"""
    val data =
      JSONObject(
        """{"pane:home":{"items":[
          {"id":"a1","col":0,"row":0,"w":1,"h":1,"tile":{"kind":"app","packageName":"com.a.b"}},
          {"id":"l1","col":1,"row":0,"w":1,"h":1,"tile":${link("grid")}},
          {"id":"wide","col":2,"row":0,"w":2,"h":1,"tile":{"kind":"folder","name":"F","tiles":[]}}]},
         "dock":[{"id":"d1","tile":${link("dock")}}],
         "focus":{"modes":[
          {"id":"work","grids":{"home":{"hide":[],"swap":{"a1":${link("swap")},"l1":{"kind":"app","packageName":"com.a.b"},"wide":${link("wide")}}}},"dock":[{"id":"w1","tile":${link("work-dock")}}]},
          {"id":"night","grids":{}}]}}"""
      )
    assertEquals("https://example.com/swap", BridgeMessages.linkTileAddress(data, "work", "home", "a1"))
    assertEquals("https://example.com/work-dock", BridgeMessages.linkTileAddress(data, "work", "home", "w1"))
    // The mode shows an app at the place of this link, and has a dock of its own; only a tile of one cell swaps.
    assertNull(BridgeMessages.linkTileAddress(data, "work", "home", "l1"))
    assertNull(BridgeMessages.linkTileAddress(data, "work", "home", "d1"))
    assertNull(BridgeMessages.linkTileAddress(data, "work", "home", "wide"))
    // Another mode, no mode, and a mode that the layout lost.
    for (mode in listOf("night", null, "gone")) {
      assertEquals("https://example.com/dock", BridgeMessages.linkTileAddress(data, mode, "home", "d1"))
      assertNull(BridgeMessages.linkTileAddress(data, mode, "home", "a1"))
      assertNull(BridgeMessages.linkTileAddress(data, mode, "home", "w1"))
    }
  }

  @Test
  fun `reads only the private image paths of the launcher host`() {
    val host = Pane.LAUNCHER_HOST
    assertEquals(PrivateImages.Image.ShortcutIcon("com.a.b", "id/with slash"), PrivateImages.parse(host, listOf("private", "shortcut", "com.a.b", "id/with slash")))
    assertEquals(PrivateImages.Image.ContactPhoto("0r1-2"), PrivateImages.parse(host, listOf("private", "contact", "0r1-2")))
    assertNull(PrivateImages.parse("example.com", listOf("private", "contact", "0r1-2")))
    assertNull(PrivateImages.parse(host, listOf("private", "shortcut", "not a package", "id")))
    assertNull(PrivateImages.parse(host, listOf("private", "contact")))
    assertNull(PrivateImages.parse(host, listOf("private", "contact", "a", "b")))
    assertNull(PrivateImages.parse(host, listOf("private", "file", "x")))
    assertTrue(PrivateImages.isPrivate(host, listOf("private", "file", "x")))
    assertTrue(!PrivateImages.isPrivate(host, listOf("launcher", "grid.html")))
  }

  @Test
  fun `a request whose handler throws gets a failure and never kills the process`() {
    val request = Request.Hello(7)
    val logged = mutableListOf<Exception>()
    val answer = BridgeMessages.answer(request, { throw IllegalArgumentException("Invalid lookup id: manifest-shortcut-wifi") }) { logged += it }
    assertEquals(false, answer.getBoolean("ok"))
    assertEquals(7, answer.getInt("id"))
    assertTrue(answer.getString("error").contains("Invalid lookup id"))
    assertEquals(1, logged.size)
  }

  @Test
  fun `a refused request fails with its reason, and a handled one succeeds, with nothing logged`() {
    val logged = mutableListOf<Exception>()
    val refused = BridgeMessages.answer(Request.Hello(8), { throw Refused(8, "Contacts access is off") }) { logged += it }
    assertEquals("Contacts access is off", refused.getString("error"))
    assertEquals(true, BridgeMessages.answer(Request.Hello(9), { true }) { logged += it }.getBoolean("ok"))
    assertTrue(logged.isEmpty())
  }

  @Test
  fun `an Error still crashes`() {
    assertThrows(StackOverflowError::class.java) { BridgeMessages.answer(Request.Hello(10), { throw StackOverflowError() }) {} }
  }

  @Test
  fun `reads the covers of a portals report and refuses bad ones (README R77)`() {
    val report = BridgeMessages.parse("""{"id":1,"type":"portals","seq":1,"items":[],"covers":[{"x":1,"y":2,"width":3,"height":4}]}""") as Request.Portals
    assertEquals(listOf(BridgeMessages.Bounds(1.0, 2.0, 3.0, 4.0)), report.covers)
    assertEquals(emptyList<BridgeMessages.Bounds>(), (BridgeMessages.parse("""{"id":1,"type":"portals","seq":1,"items":[]}""") as Request.Portals).covers)
    refusal("""{"id":1,"type":"portals","seq":1,"items":[],"covers":[{"x":1,"y":2,"width":-3,"height":4}]}""")
    refusal("""{"id":1,"type":"portals","seq":1,"items":[],"covers":{}}""")
  }
}
