package com.yardenzamir.florb

import java.security.KeyPairGenerator
import java.security.Signature
import kotlin.random.Random
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Ed25519Test {
  private fun bytes(hex: String) = requireNotNull(LauncherBundles.hex(hex))

  /** RFC 8032 section 7.1, tests 1 to 3. */
  @Test
  fun `the test vectors of RFC 8032 pass`() {
    val vectors =
      listOf(
        Triple(
          "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
          "",
          "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
        ),
        Triple(
          "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
          "72",
          "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
        ),
        Triple(
          "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
          "af82",
          "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
        ),
      )
    for ((key, message, signature) in vectors) {
      assertTrue(Ed25519.verify(bytes(key), bytes(message), bytes(signature)))
      assertFalse(Ed25519.verify(bytes(key), bytes(message + "00"), bytes(signature)))
    }
  }

  @Test
  fun `it agrees with the JDK on random messages and refuses changed ones`() {
    val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    val raw = pair.public.encoded.copyOfRange(12, 44)
    repeat(20) {
      val message = Random.nextBytes(Random.nextInt(0, 300))
      val signature = Signature.getInstance("Ed25519").apply { initSign(pair.private); update(message) }.sign()
      assertTrue(Ed25519.verify(raw, message, signature))
      val bent = signature.copyOf().also { val at = Random.nextInt(64); it[at] = (it[at].toInt() xor 1).toByte() }
      assertFalse(Ed25519.verify(raw, message, bent))
    }
  }

  @Test
  fun `a signature with s of L or more is refused`() {
    val key = bytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
    val signature = bytes("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
    // s + L: the same point, but not the canonical s.
    val s = java.math.BigInteger(1, signature.copyOfRange(32, 64).reversedArray()) + java.math.BigInteger.valueOf(2).pow(252) + java.math.BigInteger("27742317777372353535851937790883648493")
    val sBytes = s.toByteArray().reversedArray().copyOf(32)
    assertFalse(Ed25519.verify(key, ByteArray(0), signature.copyOfRange(0, 32) + sBytes))
    assertFalse(Ed25519.verify(key.copyOf(31), ByteArray(0), signature))
  }
}
