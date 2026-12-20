
import com.gtnewhorizons.retrofuturagradle.mcp.ReobfuscatedJar

plugins {
    id("com.gtnewhorizons.gtnhconvention")
}

// GregTech era adapters (DESIGN §12.6). Each era is a source set compiled against that era's GT dev jar and
// packed into the main jar; the main code loads an era's classes only after finding its marker class. The
// sources live under src/main so that tree(exporter/src/main), the exporter tree in every gameKey, covers them.
val gtRework: SourceSet by sourceSets.creating {
    java.setSrcDirs(listOf("src/main/gt-rework/java"))
    resources.setSrcDirs(emptyList<String>())
    compileClasspath += sourceSets.main.get().output + sourceSets.main.get().compileClasspath
}

configurations.named(gtRework.annotationProcessorConfigurationName) {
    extendsFrom(configurations.annotationProcessor.get())
}

dependencies {
    // The GT that GTNH 2.9.3 ships: GT5-Unofficial 5.09.54.279 (DreamAssemblerXXL releases/manifests/2.9.3.json).
    gtRework.compileOnlyConfigurationName("com.github.GTNewHorizons:GT5-Unofficial:5.09.54.279:dev") {
        isTransitive = false
    }
}

tasks.jar {
    from(gtRework.output)
}

tasks.named<ReobfuscatedJar>("reobfJar") {
    // Lets the remapper see GT's class hierarchy when an adapter reaches a vanilla member through a GT type.
    referenceClasspath.from(gtRework.compileClasspath)
}

tasks.test {
    useJUnitPlatform()
}
