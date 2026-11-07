package com.yardenzamir.florb

import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import java.net.URI
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The add sheet's requests (README R61) and the choices of the site preview. */
class SheetMessagesTest {
  private val pane =
    JSONObject()
      .put("id", "site-1")
      .put("at", JSONObject().put("x", -1).put("y", 0))
      .put("label", "Groceries")
      .put("url", "https://groceries.yarden-zamir.com/")
      .put("appHosts", JSONArray(listOf("groceries.yarden-zamir.com", "*.yarden-zamir.com")))
      .put("signInHosts", JSONArray(listOf("*.cloudflareaccess.com")))
      .put("desktopMode", false)
      .put("hiddenElements", JSONArray())
      .put("launcher", false)

  private fun message(change: (JSONObject) -> Unit = {}): String =
    JSONObject().put("id", 4).put("type", "addSite").put("label", "Groceries").put("pane", JSONObject(pane.toString())).put("writes", JSONObject()).put("open", JSONObject().put("kind", "pane")).also(change).toString()

  private fun refused(text: String) = assertThrows(Refused::class.java) { BridgeMessages.parse(text) }

  @Test
  fun `reads a new website pane with the writes and what opens after`() {
    val request = BridgeMessages.parse(message()) as Request.AddSite
    assertEquals("site-1", request.site.pane?.getString("id"))
    assertEquals(BridgeMessages.SiteOpen.Pane, request.site.open)
    val mini = BridgeMessages.parse(message { it.getJSONObject("pane").put("at", JSONObject.NULL); it.put("open", JSONObject().put("kind", "mini").put("size", "tall")) }) as Request.AddSite
    assertEquals(BridgeMessages.SiteOpen.Mini(MiniSize.TALL), mini.site.open)
    val tile = BridgeMessages.parse(message { it.put("pane", JSONObject.NULL); it.put("writes", JSONObject().put("pane:home", JSONObject().put("items", JSONArray()))); it.put("open", JSONObject().put("kind", "home")) }) as Request.AddSite
    assertNull(tile.site.pane)
    assertEquals(setOf("pane:home"), tile.site.writes.keys)
    assertTrue(BridgeMessages.sheetOnly(request))
  }

  @Test
  fun `refuses a pane with a bridge, code, other hosts or fields, and writes to other keys`() {
    refused(message { it.getJSONObject("pane").put("launcher", true) })
    refused(message { it.getJSONObject("pane").put("script", "alert(1)") })
    refused(message { it.getJSONObject("pane").put("hiddenElements", JSONArray(listOf("body"))) })
    refused(message { it.getJSONObject("pane").put("url", "https://other.example.com/") })
    refused(message { it.getJSONObject("pane").put("url", "https://appassets.androidplatform.net/launcher/grid.html").put("appHosts", JSONArray(listOf("appassets.androidplatform.net"))) })
    refused(message { it.getJSONObject("pane").put("url", "http://groceries.yarden-zamir.com/") })
    refused(message { it.getJSONObject("pane").put("appHosts", JSONArray(listOf("Bad Host"))) })
    refused(message { it.getJSONObject("pane").put("appHosts", JSONArray()) })
    refused(message { it.getJSONObject("pane").put("label", "Other") })
    refused(message { it.getJSONObject("pane").put("at", JSONObject().put("x", 0.5).put("y", 0)) })
    refused(message { it.put("label", "x".repeat(BridgeMessages.LABEL_LIMIT + 1)) })
    refused(message { it.put("writes", JSONObject().put("dock", JSONObject())) })
    refused(message { it.put("writes", JSONObject().put("pane:home", JSONArray())) })
    refused(message { it.put("open", JSONObject().put("kind", "mini").put("size", "huge")) })
    refused(message { it.put("pane", JSONObject.NULL); it.put("writes", JSONObject().put("gestures", JSONObject())) })
    refused(message { it.put("pane", JSONObject.NULL) })
  }

  @Test
  fun `the preview picks the largest home screen icon and checks the page's values`() {
    val page = SiteMeta.pageIcons(
      JSONArray()
        .put(JSONObject().put("href", "https://a.com/favicon-32.png").put("sizes", "32x32").put("rel", "icon"))
        .put(JSONObject().put("href", "https://a.com/touch.png").put("sizes", "").put("rel", "apple-touch-icon"))
        .put(JSONObject().put("href", "javascript:alert(1)").put("sizes", "512x512").put("rel", "icon"))
    )
    assertEquals(listOf("https://a.com/favicon-32.png", "https://a.com/touch.png"), page.map { it.url })
    assertEquals("https://a.com/touch.png", SiteMeta.bestIcon(page))
    val manifest = SiteMeta.manifest(
      """{"short_name":"A","theme_color":"#12AB34","icons":[{"src":"/i/192.png","sizes":"192x192"},{"src":"/i/512.png","sizes":"512x512","purpose":"maskable"},{"src":"data:image/png;base64,x","sizes":"1024x1024"}]}""",
      URI("https://a.com/app/manifest.json"),
    )
    assertEquals("A", manifest?.name)
    assertEquals("#12ab34", manifest?.themeColor)
    assertEquals(listOf("https://a.com/i/192.png"), manifest?.icons?.map { it.url })
    assertEquals("https://a.com/i/192.png", SiteMeta.bestIcon(manifest!!.icons + page))
    assertEquals("https://a.com/favicon-32.png", SiteMeta.bestIcon(page.filter { it.source == SiteMeta.Source.PAGE }))
    assertNull(SiteMeta.color("red; background:url(x)"))
    assertEquals("Shop", SiteMeta.cleanTitle("  Shop\n"))
    assertEquals(BridgeMessages.LABEL_LIMIT, SiteMeta.cleanTitle("x".repeat(90))?.length)
    assertEquals("https://a.com:8443/favicon.ico", SiteMeta.favicon("https://a.com:8443/x"))
  }
}
