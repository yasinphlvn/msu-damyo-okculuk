plugins {
    id("com.android.application")
}

// Virgülle ayrılmış site adresleri. Birden fazlaysa eşleştirme ekranından değiştirilir.
val okzarSites = providers.gradleProperty("okzarSites")
    .getOrElse("https://msu-damyo-okculuk.onrender.com,https://msu-damyo-okculuk-rmy4.onrender.com")

android {
    namespace = "app.okzar.wear"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.okzar.wear"
        minSdk = 30 // Wear OS 3: Galaxy Watch 4 ve üzeri
        // 36'da nabız izni READ_HEART_RATE'e ayrılıyor; 35'te sistem ikisini de BODY_SENSORS ile karşılıyor
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
        buildConfigField("String", "SITES", "\"$okzarSites\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            // Deneme sürümü elle kurulur. Play Store'a çıkarken gerçek bir imza anahtarı gerekir.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
