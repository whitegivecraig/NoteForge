import java.io.File
import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// 可选的外部正式签名配置：仓库根目录 keystore.properties
// storeFile / storePassword / keyAlias / keyPassword
val releaseKeystoreProps = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val releaseKeystoreFile: File? = releaseKeystoreProps.getProperty("storeFile")?.let { path ->
    val direct = File(path)
    val candidate = if (direct.isAbsolute) direct else rootProject.file(path)
    if (candidate.exists()) candidate else null
}

android {
    compileSdk = 37
    namespace = "com.noteforge.zhishu"
    defaultConfig {
        // NoteForge 支持局域网直连同步（http://192.168.x.x:8765）、局域网 Ollama、
        // 自建 HTTP WebDAV 以及校内 http:// 教务网，Release 包也需放行明文 HTTP。
        manifestPlaceholders["usesCleartextTraffic"] = "true"
        applicationId = "com.noteforge.zhishu"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        // 极限瘦身：严格只打包 arm64-v8a，剔除 ML Kit 等第三方依赖携带的
        // armeabi-v7a / x86 / x86_64 原生库。
        ndk {
            abiFilters.clear()
            abiFilters += listOf("arm64-v8a")
        }
    }
    packaging {
        jniLibs {
            // .so 在 APK 内启用 deflate 压缩，显著缩小安装包体积。
            useLegacyPackaging = true
            excludes += setOf(
                "**/armeabi/**",
                "**/armeabi-v7a/**",
                "**/x86/**",
                "**/x86_64/**",
            )
        }
    }
    signingConfigs {
        if (releaseKeystoreFile != null) {
            create("release") {
                storeFile = releaseKeystoreFile
                storePassword = releaseKeystoreProps.getProperty("storePassword")
                keyAlias = releaseKeystoreProps.getProperty("keyAlias")
                keyPassword = releaseKeystoreProps.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            isShrinkResources = false
        }
        getByName("release") {
            optimization {
               enable = true
            }
            // 极限瘦身：R8 代码压缩 + 资源压缩；保留规则见 proguard-rules.pro。
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                file("proguard-rules.pro"),
                file("proguard-tauri.pro"),
            )
            // 有外部 keystore 用正式签名；没有则回退 debug 签名，
            // 保证 assembleArm64Release 能直接产出可安装的瘦身 APK。
            signingConfig = if (releaseKeystoreFile != null) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("com.google.mlkit:text-recognition-chinese:16.0.1")
    // v2.5 原生划词：API < 35 的 PDF 文字层提取回退（纯 Java，Apache-2.0，无 native 库）。
    implementation("com.tom-roush:pdfbox-android:2.0.27.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
