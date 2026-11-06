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
    assertEquals(Request.Notifications(9, "com.whatsapp"), BridgeMessages.parse("""{"id":9,"type":"notifications","packageName":"com.whatsapp"}"""))
    assertEquals(Request.DismissNotification(10, "0|com.whatsapp|1|null|10123"), BridgeMessages.parse("""{"id":10,"type":"dismissNotification","key":"0|com.whatsapp|1|null|10123"}"""))
    assertEquals(Request.OpenNotificationAccess(11), BridgeMessages.parse("""{"id":11,"type":"openNotificationAccess"}"""))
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
    val app = "/data/user/0/com.yardenzamir.florb/cache/icons"
    val pack = "/data/user/0/com.yardenzamir.florb/files/icon-cache"
    assertEquals(
      "https://appassets.androidplatform.net/icons/app/com.android.chrome.png?load=3",
      LauncherAssets.iconAddress("file://$app/com.android.chrome.png?load=3", app, pack),
    )
    assertEquals(
      "https://appassets.androidplatform.net/icons/pack/florb-neo-1/icon-a%252Fb.png",
      LauncherAssets.iconAddress("file://$pack/florb-neo-1/icon-a%252Fb.png", app, pack),
    )
    assertEquals("", LauncherAssets.iconAddress("file://$app/../../shared_prefs/florb.xml", app, pack))
    assertEquals("", LauncherAssets.iconAddress("file:///data/user/0/com.yardenzamir.florb/files/icon-packs/x.json", app, pack))
    assertEquals("", LauncherAssets.iconAddress("https://example.com/x.png", app, pack))
  }
}
