package com.yardenzamir.florb

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** The checks of the exported entry point (README R60): what other apps may ask, and nothing else. */
class FlorbActionsTest {
  private fun refused(text: String) = assertThrows(text, FlorbActions.Refused::class.java) { FlorbActions.parse(text) }

  @Test
  fun `every action reads back from its own address`() {
    val actions =
      listOf(
        FlorbAction.Home,
        FlorbAction.NextPane,
        FlorbAction.PreviousPane,
        FlorbAction.Drawer,
        FlorbAction.Search,
        FlorbAction.Recents,
        FlorbAction.GridMenu,
        FlorbAction.Notifications,
        FlorbAction.Lock,
        FlorbAction.Settings,
        FlorbAction.Editor,
        FlorbAction.LastApp,
        FlorbAction.ActionList,
        FlorbAction.Pane("site-1"),
        FlorbAction.MiniPane("site-1 ü&=?", MiniSize.TALL),
        FlorbAction.Folder("home", "folder:a b"),
        FlorbAction.App("com.android.chrome"),
        FlorbAction.AddSite(null),
        FlorbAction.AddSite("https://example.com/a?b=c&d=e%20f+g"),
      )
    for (action in actions) assertEquals(action.uri, action, FlorbActions.parse(action.uri))
    assertEquals("florb://action/miniPane?pane=site-1%20%C3%BC%26%3D%3F&size=tall", FlorbAction.MiniPane("site-1 ü&=?", MiniSize.TALL).uri)
    assertEquals("florb://action/pane?pane=site-1", FlorbAction.Pane("site-1").uri)
  }

  @Test
  fun `refuses other schemes, unknown kinds and parameters, and values out of range`() {
    refused("https://example.com")
    refused("intent://action/search#Intent;end")
    refused("florb://action/evaluate")
    refused("florb://action/search?q=x")
    refused("florb://action/search#x")
    refused("florb://user@action/search")
    refused("florb://action:80/search")
    refused("florb://other/search")
    // A map cell is not a pane: "Go to a pane" names the pane, so it follows a moved pane (README R84).
    refused("florb://action/pane?x=0&y=1")
    refused("florb://action/pane?pane=")
    refused("florb://action/pane?pane=a&pane=b")
    refused("florb://action/miniPane?pane=a&size=huge")
    refused("florb://action/miniPane?pane=&size=small")
    refused("florb://action/miniPane?pane=${"p".repeat(BridgeMessages.PANE_ID_LIMIT + 1)}&size=small")
    refused("florb://action/miniPane?pane=a%0Ab&size=small")
    refused("florb://action/folder?pane=home")
    refused("florb://action/app?package=../../x")
    refused("florb://action/app?package=a%ZZ")
    refused("florb://add?url=http://example.com")
    refused("florb://add?url=javascript:alert(1)")
    refused("florb://add?url=https://a@b.com")
    refused("florb://add/x?url=https://example.com")
    refused("florb://add?url=https://example.com&open=1")
    refused("florb://action/" + "x".repeat(FlorbActions.URI_LIMIT))
  }

  @Test
  fun `next and previous pane go in reading order, the top row first`() {
    assertEquals(listOf(0 to 1, -1 to 0, 0 to 0, 1 to 0, 0 to -1), FlorbActions.readingOrder(listOf(0 to 0, 1 to 0, 0 to -1, -1 to 0, 0 to 1)))
  }

  @Test
  fun `the dynamic shortcuts are the most shown panes on the map, never Home`() {
    val panes = mapOf("home" to (0 to 0), "a" to (1 to 0), "b" to (-1 to 0), "c" to (0 to 1))
    assertEquals(listOf("b", "a"), PaneShortcuts.top(mapOf("home" to 99, "a" to 3, "b" to 5, "c" to 3, "gone" to 50), panes))
  }

  @Test
  fun `the manifest has one action alias per entry of Alias, each exported and aimed at FlorbActionActivity`() {
    val manifest = File("src/main/AndroidManifest.xml").readText()
    val aliases =
      manifest.split("<activity-alias").drop(1).map { block ->
        val tag = block.substringBefore(">")
        Triple(tag.substringAfter("android:name=\"").substringBefore("\""), tag.substringAfter("android:targetActivity=\"").substringBefore("\""), tag.contains("android:exported=\"true\""))
      }.filter { it.first.startsWith("com.yardenzamir.florb.action.") }
    assertEquals(FlorbActions.Alias.entries.map { it.className }.sorted(), aliases.map { it.first }.sorted())
    aliases.forEach { (name, target, exported) ->
      assertEquals(name, ".FlorbActionActivity", target)
      assertEquals(name, true, exported)
    }
  }
}
