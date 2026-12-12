#!/bin/bash
#
# Builds Catalog's iPhone app. Needs a Mac with Xcode, so it runs on GitHub's Mac builder
# (.github/workflows/build-ios.yml), never on the Windows PC.
#
#   bash ios/build.sh             build-ios/Catalog.ipa, unsigned, for iPhones
#   bash ios/build.sh simulator   build-ios/sim/Catalog.app, for the Mac's pretend iPhone (testing)
#   bash ios/build.sh store       build-ios/store/Catalog.ipa, signed for App Store Connect (TestFlight)
#
# "store" needs, set by the workflow from its secrets (ios/TESTFLIGHT.md):
#   IOS_PROFILE_PATH    the App Store provisioning profile (.mobileprovision)
#   IOS_SIGN_IDENTITY   the distribution certificate's SHA-1, already in a keychain
#   IOS_KEYCHAIN        that keychain (optional)
# and Xcode 26 or newer: App Store Connect takes nothing built with an older iOS SDK.
#
# BUILD_NUMBER (the workflow's run number) becomes CFBundleVersion, so every build is newer.
#
# No Xcode project: the Swift files are compiled straight into an app folder, the way the Fire TV
# app is built without Gradle (scripts/build-tv.mjs). What Xcode would add by itself (the compiled
# icons, the DT… keys saying which Xcode built it, the signature) is added here by hand.
set -euo pipefail
cd "$(dirname "$0")/.."

KIND="${1:-iphone}"
case "$KIND" in
	simulator)
		SDK_NAME=iphonesimulator
		TARGET="$(uname -m)-apple-ios15.0-simulator"
		OUT=build-ios/sim
		APP=$OUT/Catalog.app
		SPEED=-Onone
		rm -rf "$OUT"
		;;
	iphone)
		SDK_NAME=iphoneos
		TARGET=arm64-apple-ios15.0
		OUT=build-ios
		APP=$OUT/Payload/Catalog.app
		SPEED=-O
		rm -rf "$OUT/Payload" "$OUT/Catalog.ipa"
		;;
	store)
		SDK_NAME=iphoneos
		TARGET=arm64-apple-ios15.0
		OUT=build-ios/store
		APP=$OUT/Payload/Catalog.app
		SPEED=-O
		rm -rf "$OUT"
		: "${IOS_PROFILE_PATH:?store needs IOS_PROFILE_PATH (the .mobileprovision)}"
		: "${IOS_SIGN_IDENTITY:?store needs IOS_SIGN_IDENTITY (the distribution certificate)}"
		;;
	*)
		echo "Unknown kind: $KIND (iphone, simulator or store)"
		exit 1
		;;
esac
mkdir -p "$APP"
WORK="$OUT/work"
rm -rf "$WORK"
mkdir -p "$WORK"

SDK="$(xcrun --sdk "$SDK_NAME" --show-sdk-path)"
echo "Building $KIND for $TARGET with $(xcrun swiftc --version 2>&1 | head -1)"
xcrun --sdk "$SDK_NAME" swiftc \
	-target "$TARGET" -sdk "$SDK" \
	-swift-version 5 "$SPEED" -wmo \
	-module-name Catalog -parse-as-library \
	ios/Catalog/*.swift \
	-o "$APP/Catalog"

# What goes in the app beside the program itself.
cp ios/Info.plist "$APP/Info.plist"
cp ios/PrivacyInfo.xcprivacy "$APP/PrivacyInfo.xcprivacy"
printf 'APPL????' > "$APP/PkgInfo"
# The no-ads script is the one the computer and the Fire TV use: one file, three places.
cp android/assets/twitch.js "$APP/twitch.js"
cp android/assets/youtube-tv.js "$APP/youtube-tv.js"
cp ios/Catalog/youtube-phone.js "$APP/youtube-phone.js"

PLIST="$APP/Info.plist"
# Sets a key in the app's Info.plist, adding it if it isn't there yet.
setkey() {
	/usr/libexec/PlistBuddy -c "Set :$1 $3" "$PLIST" 2>/dev/null \
		|| /usr/libexec/PlistBuddy -c "Add :$1 $2 $3" "$PLIST"
}

# The icon and the opening screen, compiled from ios/Assets.xcassets the way Xcode does (App Store
# Connect wants the compiled kind, with CFBundleIconName). The pictures come from Catalog's own icons
# (scripts/make-icon.mjs): the pink square phones use on the Home Screen, and the pink circle.
ASSETS="$WORK/Assets.xcassets"
cp -R ios/Assets.xcassets "$ASSETS"
sips -z 1024 1024 static/icon-phone.png --out "$ASSETS/AppIcon.appiconset/icon-1024.png" >/dev/null
# App Store icons can't have a see-through layer: round-trip through JPEG if sips added one.
if sips -g hasAlpha "$ASSETS/AppIcon.appiconset/icon-1024.png" | grep -q 'hasAlpha: yes'; then
	sips -s format jpeg -s formatOptions best "$ASSETS/AppIcon.appiconset/icon-1024.png" --out "$WORK/icon.jpg" >/dev/null
	sips -s format png "$WORK/icon.jpg" --out "$ASSETS/AppIcon.appiconset/icon-1024.png" >/dev/null
fi
sips -z 288 288 static/icon.png --out "$ASSETS/LaunchIcon.imageset/launch-icon.png" >/dev/null

ICONS=compiled
if xcrun actool "$ASSETS" \
	--compile "$APP" \
	--platform "$SDK_NAME" \
	--minimum-deployment-target 15.0 \
	--target-device iphone \
	--app-icon AppIcon \
	--output-partial-info-plist "$WORK/assets-info.plist" \
	--output-format human-readable-text --errors --warnings; then
	/usr/libexec/PlistBuddy -c "Merge $WORK/assets-info.plist" "$PLIST"
else
	# The way the app was built before TestFlight: plain picture files. Fine for SideStore and the
	# pretend iPhone, not accepted by App Store Connect.
	ICONS=plain
	echo "::warning::actool couldn't compile ios/Assets.xcassets; using plain icon files instead"
	sips -z 120 120 static/icon-phone.png --out "$APP/AppIcon60x60@2x.png" >/dev/null
	sips -z 180 180 static/icon-phone.png --out "$APP/AppIcon60x60@3x.png" >/dev/null
	/usr/libexec/PlistBuddy \
		-c "Add :CFBundleIcons dict" \
		-c "Add :CFBundleIcons:CFBundlePrimaryIcon dict" \
		-c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles array" \
		-c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon60x60" \
		"$PLIST"
fi

# The build number: the workflow's run number, so each build is newer than the last.
if [ -n "${BUILD_NUMBER:-}" ]; then
	setkey CFBundleVersion string "$BUILD_NUMBER"
fi

# What Xcode writes about itself. App Store Connect reads these to check the app was built with an
# iOS SDK it still takes (Xcode 26 / iOS 26 since April 2026).
XCODE_VERSION="$(xcodebuild -version | awk '/^Xcode/ {print $2}')"
XCODE_BUILD="$(xcodebuild -version | awk '/^Build version/ {print $3}')"
IFS=. read -r XMAJOR XMINOR XPATCH <<< "$XCODE_VERSION"
SDK_VERSION="$(xcrun --sdk "$SDK_NAME" --show-sdk-version)"
SDK_BUILD="$(xcrun --sdk "$SDK_NAME" --show-sdk-build-version)"
setkey DTPlatformName string "$SDK_NAME"
setkey DTPlatformVersion string "$SDK_VERSION"
setkey DTPlatformBuild string "$SDK_BUILD"
setkey DTSDKName string "$SDK_NAME$SDK_VERSION"
setkey DTSDKBuild string "$SDK_BUILD"
setkey DTXcode string "$(printf '%02d%d%d' "$XMAJOR" "${XMINOR:-0}" "${XPATCH:-0}")"
setkey DTXcodeBuild string "$XCODE_BUILD"
setkey DTCompiler string com.apple.compilers.llvm.clang.1_0
setkey BuildMachineOSBuild string "$(sw_vers -buildVersion)"
echo "Xcode $XCODE_VERSION ($XCODE_BUILD), $SDK_NAME SDK $SDK_VERSION"

if [ "$KIND" = "simulator" ]; then
	/usr/libexec/PlistBuddy \
		-c "Set :CFBundleSupportedPlatforms:0 iPhoneSimulator" \
		-c "Delete :UIRequiredDeviceCapabilities" \
		"$PLIST"
fi

if [ "$KIND" = "store" ]; then
	if [ "$ICONS" != "compiled" ]; then
		echo "App Store Connect needs the compiled icons, and actool failed (above)."
		exit 1
	fi
	if [ "$XMAJOR" -lt 26 ]; then
		echo "Xcode $XCODE_VERSION is too old: App Store Connect takes builds from Xcode 26 or newer."
		exit 1
	fi

	# What the profile says: the App ID (team id + bundle id) the app must have.
	security cms -D -i "$IOS_PROFILE_PATH" > "$WORK/profile.plist"
	profile() { /usr/libexec/PlistBuddy -c "Print :$1" "$WORK/profile.plist"; }
	APP_ID="$(profile Entitlements:application-identifier)"
	TEAM="$(profile Entitlements:com.apple.developer.team-identifier)"
	BUNDLE_ID="${APP_ID#"$TEAM".}"
	echo "Profile: \"$(profile Name)\", bundle id $BUNDLE_ID, team $TEAM, ends $(profile ExpirationDate)"
	if profile ProvisionedDevices >/dev/null 2>&1; then
		echo "This profile lists phones, so it's a Development or Ad Hoc profile."
		echo "TestFlight needs an \"App Store Connect\" (distribution) profile: ios/TESTFLIGHT.md, step 4."
		exit 1
	fi
	if [ "$BUNDLE_ID" = "*" ] || [ -z "$BUNDLE_ID" ]; then
		echo "The profile is for a wildcard App ID; TestFlight needs an explicit one (ios/TESTFLIGHT.md, step 2)."
		exit 1
	fi
	setkey CFBundleIdentifier string "$BUNDLE_ID"
	cp "$IOS_PROFILE_PATH" "$APP/embedded.mobileprovision"

	# The entitlements Xcode would sign an App Store build with, from the profile's own values.
	ENT="$WORK/entitlements.plist"
	/usr/libexec/PlistBuddy \
		-c "Add :application-identifier string $APP_ID" \
		-c "Add :com.apple.developer.team-identifier string $TEAM" \
		-c "Add :get-task-allow bool false" \
		-c "Add :keychain-access-groups array" \
		-c "Add :keychain-access-groups:0 string $APP_ID" \
		"$ENT"
	if [ "$(profile Entitlements:beta-reports-active 2>/dev/null || true)" = "true" ]; then
		/usr/libexec/PlistBuddy -c "Add :beta-reports-active bool true" "$ENT"
	fi
	echo "Entitlements:"
	cat "$ENT"
fi

plutil -lint "$PLIST" "$APP/PrivacyInfo.xcprivacy"
plutil -convert binary1 "$PLIST"

if [ "$KIND" = "store" ]; then
	if [ -n "${IOS_KEYCHAIN:-}" ]; then
		codesign --force --sign "$IOS_SIGN_IDENTITY" --keychain "$IOS_KEYCHAIN" \
			--entitlements "$WORK/entitlements.plist" --generate-entitlement-der \
			--timestamp=none "$APP"
	else
		codesign --force --sign "$IOS_SIGN_IDENTITY" \
			--entitlements "$WORK/entitlements.plist" --generate-entitlement-der \
			--timestamp=none "$APP"
	fi
	codesign --verify --strict --verbose=2 "$APP"
	codesign --display --verbose=2 "$APP" 2>&1 | grep -E '^(Identifier|Authority|TeamIdentifier)='
else
	# A stand-in signature, so the app folder is well-formed. SideStore replaces it.
	codesign --force --sign - --timestamp=none "$APP"
fi

echo "Uses:"
xcrun otool -L "$APP/Catalog" | tail -n +2

if [ "$KIND" != "simulator" ]; then
	rm -rf "$WORK"
	(cd "$OUT" && zip -qry Catalog.ipa Payload)
	ls -l "$OUT/Catalog.ipa"
fi
