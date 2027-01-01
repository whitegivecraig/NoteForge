# NoteForge v1.5 APK 极限瘦身（Release + R8）保留规则
# 目标：开启 isMinifyEnabled / isShrinkResources 后，Tauri / WebView JS Bridge /
# MainActivity / NativeInkActivity / InkCanvasView / ML Kit 中文 OCR 均不被误删。

# 保留注解、泛型签名、内部类与行号信息（JNI / 反射 / 堆栈可读）
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, Exceptions
-keepattributes JavascriptInterface
-renamesourcefileattribute SourceFile
-keepattributes SourceFile,LineNumberTable

# ---------------------------------------------------------------------------
# 1. Tauri 宿主与全部应用类（JS Bridge、Activity、自定义 View、原生手写）
# ---------------------------------------------------------------------------
-keep class app.tauri.** { *; }
-keepclassmembers class app.tauri.** { *; }
-keep class com.noteforge.zhishu.** { *; }
-keepclassmembers class com.noteforge.zhishu.** { *; }

# AndroidManifest 中声明的 Activity 入口
-keep class com.noteforge.zhishu.MainActivity { *; }
-keep class com.noteforge.zhishu.NativeInkActivity { *; }
-keep class com.noteforge.zhishu.StudyWebActivity { *; }
-keep class com.noteforge.zhishu.StudyWebActivity$* { *; }
-keepclassmembers class com.noteforge.zhishu.StudyWebActivity$* { *; }
-keep class com.noteforge.zhishu.TauriActivity { *; }

# 原生手写 / PDF 画布 View（XML / 代码反射与 JNI 回调入口）
-keep class com.noteforge.zhishu.InkCanvasView { *; }
-keep class com.noteforge.zhishu.InkCanvasView$* { *; }
-keepclassmembers class com.noteforge.zhishu.InkCanvasView$* { *; }

# ---------------------------------------------------------------------------
# 2. WebView JavaScript Bridge（window.NoteForgeNative）
# ---------------------------------------------------------------------------
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.noteforge.zhishu.MainActivity$NativeBridge {
    public *;
}
-keep class com.noteforge.zhishu.MainActivity$NativeBridge { *; }
-keepclassmembers class * extends android.webkit.WebViewClient { *; }
-keepclassmembers class * extends android.webkit.WebChromeClient { *; }
-keep class androidx.webkit.** { *; }
-dontwarn androidx.webkit.**

# ---------------------------------------------------------------------------
# 3. Rust / JNI 入口
# ---------------------------------------------------------------------------
-keepclasseswithmembernames class * {
    native <methods>;
}
-keep class * {
    native <methods>;
}
# Rust 侧通过 JNI 按类名/方法名查找的回调
-keep class org.json.** { *; }
-dontwarn org.json.**

# ---------------------------------------------------------------------------
# 4. ML Kit 中文 OCR（反射发现 + 原生 JNI 库加载）
# ---------------------------------------------------------------------------
-keep class com.google.mlkit.** { *; }
-keepclassmembers class com.google.mlkit.** { *; }
-keep class com.google.mlkit.vision.text.** { *; }
-keep class com.google.mlkit.vision.text.chinese.** { *; }
-keep class com.google.mlkit.vision.common.** { *; }
-keep class com.google.mlkit.common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_chinese.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_bundled_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_bundled_zh.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode.** { *; }
-keep class com.google.android.gms.common.internal.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**

# ML Kit 组件注册与反射构造（ComponentDiscovery / RemoteModelManager）
-keep class * extends com.google.mlkit.common.sdkinternal.ModelInfoRetriever { *; }
-keep class * extends com.google.firebase.components.ComponentRegistrar { *; }
-keepclassmembers class * {
    @com.google.firebase.components.* <fields>;
}
-dontwarn com.google.firebase.**

# ---------------------------------------------------------------------------
# 5. Kotlin / 通用
# ---------------------------------------------------------------------------
-keep class kotlin.Metadata { *; }
-keep class kotlin.jvm.internal.** { *; }
-dontwarn kotlin.**
-keepclassmembers class * implements java.io.Serializable { *; }

# Jackson（Tauri 依赖）在 Android 上引用了桌面 JDK 才有的 java.beans 注解
-dontwarn java.beans.ConstructorProperties
-dontwarn java.beans.Transient

# ---------------------------------------------------------------------------
# 6. PdfBox-Android（v2.5 原生划词：API < 35 的 PDF 文字层回退）
# ---------------------------------------------------------------------------
-keep class com.tom_roush.pdfbox.** { *; }
-keep class com.tom_roush.fontbox.** { *; }
-keep class com.tom_roush.harmony.** { *; }
-dontwarn com.tom_roush.**
-dontwarn org.bouncycastle.**
-dontwarn javax.activation.**
