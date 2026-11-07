package com.yardenzamir.florb

import java.math.BigInteger
import java.security.MessageDigest

/**
 * Ed25519 signature checks (RFC 8032, section 5.1.7), after the reference code of RFC 8032 section 6. Only verification:
 * the launcher never signs.
 *
 * Known limit: Android has `Signature.getInstance("Ed25519")` only from API 33, and no software key factory for it on
 * Android 12 to 15, and a crypto library does not fit the APK size limit without R8. Revisit when minSdk is 33 or more
 * and the platform takes a raw Ed25519 public key: then use the platform. Ed25519Test.kt checks this code against the
 * JDK's Ed25519 and the test vectors of RFC 8032.
 */
object Ed25519 {
  /** `BigInteger.TWO` is API 33 on Android. */
  private val TWO: BigInteger = BigInteger.valueOf(2)
  private val P: BigInteger = TWO.pow(255) - BigInteger.valueOf(19)
  private val L: BigInteger = TWO.pow(252) + BigInteger("27742317777372353535851937790883648493")
  private val D: BigInteger = BigInteger.valueOf(-121665).mod(P) * BigInteger.valueOf(121666).modInverse(P) % P
  private val SQRT_M1: BigInteger = TWO.modPow((P - BigInteger.ONE) / BigInteger.valueOf(4), P)

  /** A point in extended coordinates: x = X/Z, y = Y/Z, x * y = T/Z. */
  private class Point(val x: BigInteger, val y: BigInteger, val z: BigInteger, val t: BigInteger)

  private val BASE: Point = run {
    val y = BigInteger.valueOf(4) * BigInteger.valueOf(5).modInverse(P) % P
    val x = requireNotNull(recoverX(y, 0))
    Point(x, y, BigInteger.ONE, x * y % P)
  }
  private val IDENTITY = Point(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO)

  /** True when [signature] (64 bytes) is a valid signature of [message] by the raw public key [publicKey] (32 bytes). */
  fun verify(publicKey: ByteArray, message: ByteArray, signature: ByteArray): Boolean {
    if (publicKey.size != 32 || signature.size != 64) return false
    val a = decompress(publicKey) ?: return false
    val rBytes = signature.copyOfRange(0, 32)
    val r = decompress(rBytes) ?: return false
    val s = littleEndian(signature.copyOfRange(32, 64))
    if (s >= L) return false
    val digest = MessageDigest.getInstance("SHA-512")
    digest.update(rBytes)
    digest.update(publicKey)
    digest.update(message)
    val h = littleEndian(digest.digest()).mod(L)
    return equal(multiply(s, BASE), add(r, multiply(h, a)))
  }

  private fun add(p: Point, q: Point): Point {
    val a = (p.y - p.x) * (q.y - q.x) % P
    val b = (p.y + p.x) * (q.y + q.x) % P
    val c = TWO * p.t * q.t % P * D % P
    val d = TWO * p.z * q.z % P
    val e = b - a
    val f = d - c
    val g = d + c
    val h = b + a
    return Point(e * f % P, g * h % P, f * g % P, e * h % P)
  }

  private fun multiply(scalar: BigInteger, point: Point): Point {
    var result = IDENTITY
    var addend = point
    for (bit in 0 until scalar.bitLength()) {
      if (scalar.testBit(bit)) result = add(result, addend)
      addend = add(addend, addend)
    }
    return result
  }

  private fun equal(p: Point, q: Point): Boolean =
    (p.x * q.z - q.x * p.z).mod(P).signum() == 0 && (p.y * q.z - q.y * p.z).mod(P).signum() == 0

  private fun recoverX(y: BigInteger, sign: Int): BigInteger? {
    if (y >= P) return null
    val y2 = y * y % P
    val x2 = (y2 - BigInteger.ONE) * (D * y2 + BigInteger.ONE).modInverse(P) % P
    if (x2.mod(P).signum() == 0) return if (sign == 1) null else BigInteger.ZERO
    var x = x2.mod(P).modPow((P + BigInteger.valueOf(3)) / BigInteger.valueOf(8), P)
    if ((x * x - x2).mod(P).signum() != 0) x = x * SQRT_M1 % P
    if ((x * x - x2).mod(P).signum() != 0) return null
    if (x.testBit(0) != (sign == 1)) x = P - x
    return x
  }

  private fun decompress(bytes: ByteArray): Point? {
    val value = littleEndian(bytes)
    val sign = if (value.testBit(255)) 1 else 0
    val y = value.clearBit(255)
    val x = recoverX(y, sign) ?: return null
    return Point(x, y, BigInteger.ONE, x * y % P)
  }

  private fun littleEndian(bytes: ByteArray): BigInteger = BigInteger(1, bytes.reversedArray())
}
