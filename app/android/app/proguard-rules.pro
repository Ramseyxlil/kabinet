# flutter_local_notifications uses Gson with generic types
-keep class com.dexterous.** { *; }
-keep class com.google.gson.** { *; }
-keepattributes Signature
-keepattributes *Annotation*
# WorkManager
-keep class androidx.work.** { *; }
-dontwarn com.google.android.play.core.**
