' As on the Fire TV: the menu's screens (Search, Home, Movies, TV Shows, Anime, My Library,
' Live TV, YouTube, Settings) sit beside the menu; a title's page, the player, "Who's watching" and
' finding the computer open over them, one on another. Back closes the top one; on a menu
' screen it opens the menu; with the menu open it goes Home; from Home it leaves the app.
' Each screen asks for the next by setting its `action` field: { go: "title", ... }.
' Where Catalog is, its PIN sign-in, the profile watching and the player's settings are kept on
' the Roku (registry).

sub init()
    m.top.backgroundURI = ""
    m.global.addFields({ server: "", token: "", profile: 0, profileName: "", profileColor: "", captions: true, autoSkip: true, autoplay: true, autoTiming: true, captionBox: false, captionSize: "medium", rokuOutdated: false, rokuAppHow: "", words: {} })
    saved = CreateObject("roRegistrySection", "catalog")
    initLook(saved)
    if saved.Exists("server") then m.global.server = saved.Read("server")
    if saved.Exists("token") then m.global.token = saved.Read("token")
    if saved.Exists("profile") then m.global.profile = saved.Read("profile").ToInt()
    if saved.Exists("profileName") then m.global.profileName = saved.Read("profileName")
    if saved.Exists("profileColor") then m.global.profileColor = saved.Read("profileColor")
    ' On a TV these start on, as on the Fire TV (each can be turned off in Settings).
    for each name in ["captions", "autoSkip", "autoplay", "autoTiming", "captionBox"]
        if saved.Exists(name) then m.global.setField(name, saved.Read(name) = "1")
    end for
    if saved.Exists("captionSize") then m.global.captionSize = saved.Read("captionSize")
    m.checkedVersion = false
    m.menuScreenGroup = m.top.findNode("menuScreen")
    m.nav = m.top.findNode("nav")
    m.global.observeFieldScoped("look", "onSceneLook")
    onSceneLook()
    m.nav.observeField("chosen", "onMenu")
    m.screens = m.top.findNode("screens")
    m.stack = []
    m.menuScreen = invalid
    m.place = ""
    push("connect", {})
end sub

sub onSceneLook()
    palette = lookPalette()
    m.top.backgroundColor = palette.paper
    m.top.findNode("background").color = palette.paper
    m.nav.look = palette
end sub

' The screen component for each place.
function screenFor(place as String) as String
    names = {
        connect: "ConnectScreen", profiles: "ProfileScreen", title: "TitleScreen", play: "PlayerScreen",
        home: "ShelfScreen", movies: "ShelfScreen", tv: "ShelfScreen", anime: "ShelfScreen",
        library: "LibraryScreen", live: "LiveScreen", search: "SearchScreen", settings: "SettingsScreen",
        youtube: "YouTubeScreen"
    }
    return names[place]
end function

function isMenuPlace(place as String) as Boolean
    return Instr(1, " home movies tv anime library live youtube search settings ", " " + place + " ") > 0
end function

' One of the menu's screens, beside the menu (the one before goes).
sub showMenuScreen(place as String)
    m.nav.who = m.global.profileName
    m.nav.whoColor = m.global.profileColor
    m.nav.visible = true
    m.nav.current = place
    if m.place <> place or m.menuScreen = invalid then
        if m.menuScreen <> invalid then
            m.menuScreen.unobserveField("action")
            m.menuScreen.closing = true
            m.menuScreenGroup.removeChild(m.menuScreen)
        end if
        screen = CreateObject("roSGNode", screenFor(place))
        screen.observeField("action", "onAction")
        m.menuScreenGroup.appendChild(screen)
        m.menuScreen = screen
        m.place = place
        screen.params = { place: place }
    end if
    m.menuScreenGroup.visible = true
    m.menuScreen.setFocus(true)
    ' Once, after connecting: is the computer's Roku app newer than this one?
    if not m.checkedVersion then
        m.checkedVersion = true
        api("/api/roku/hello", {}, "onHello")
        ' The words in the profile's language, and again whenever someone else starts watching.
        loadWords()
        m.global.observeField("profile", "loadWords")
    end if
end sub

' The computer has a newer Roku app: said once, and in Settings (it only reaches this Roku when
' it's installed again from the computer).
sub onHello(event as Object)
    answer = event.getData()
    if not answer.ok then return
    readDesktopLook(answer.data.look)
    ' The computer is installing the newer app on this Roku (its developer password is remembered
    ' there): this app closes and the new one opens by itself.
    if answer.data.updating <> invalid then
        if answer.data.updating then
            dialog = CreateObject("roSGNode", "StandardMessageDialog")
            dialog.title = loc("Updating Catalog")
            dialog.message = [loc("A newer version of this app is being installed from the computer. Catalog reopens by itself in a moment.")]
            m.top.dialog = dialog
            return
        end if
    end if
    if answer.data.rokuApp = invalid then return
    if answer.data.rokuApp <= appVersion() then return
    m.global.rokuOutdated = true
    ' The steps come from the computer, so their words can change without a new Roku app.
    how = text(answer.data.rokuAppHow)
    if how = "" then how = loc("On the computer Catalog runs on, open Settings, then TV and phones. Under Catalog on a Roku, choose Find Rokus, pick this Roku, type its developer password, then choose Install.")
    m.global.rokuAppHow = how
    dialog = CreateObject("roSGNode", "StandardMessageDialog")
    dialog.title = loc("A new Catalog app for this Roku")
    dialog.message = [loc("The computer Catalog runs on has a newer version of this app."), how]
    dialog.buttons = ["OK"]
    dialog.observeField("buttonSelected", "onHelloClosed")
    m.helloDialog = dialog
    m.top.dialog = dialog
end sub

sub onHelloClosed()
    m.helloDialog.close = true
end sub

' A screen over everything (the menu and its screen hidden meanwhile).
sub push(place as String, params as Object)
    if m.stack.Count() > 0 then m.stack.Peek().visible = false
    m.nav.visible = false
    m.menuScreenGroup.visible = false
    screen = CreateObject("roSGNode", screenFor(place))
    screen.observeField("action", "onAction")
    m.screens.appendChild(screen)
    m.stack.Push(screen)
    screen.params = params
    screen.setFocus(true)
end sub

' The top screen goes (told first, to stop its video and save its place).
sub pop()
    screen = m.stack.Pop()
    screen.unobserveField("action")
    screen.closing = true
    m.screens.removeChild(screen)
    if m.stack.Count() > 0 then
        under = m.stack.Peek()
        under.visible = true
        under.setFocus(true)
        under.resumed = true
    else if m.menuScreen <> invalid then
        m.nav.visible = true
        m.menuScreenGroup.visible = true
        m.menuScreen.setFocus(true)
        m.menuScreen.resumed = true
    end if
end sub

sub clearStack()
    while m.stack.Count() > 0
        screen = m.stack.Pop()
        screen.unobserveField("action")
        screen.closing = true
        m.screens.removeChild(screen)
    end while
end sub

sub onMenu()
    place = m.nav.chosen
    if place = "profiles" then
        push("profiles", {})
    else
        showMenuScreen(place)
    end if
end sub

sub onAction(event as Object)
    action = event.getData()
    if action = invalid or action.go = invalid then return
    go = action.go
    if go = "back" then
        if m.stack.Count() > 0 then pop()
    else if go = "connect" then
        m.checkedVersion = false
        readDesktopLook(invalid)
        clearStack()
        push("connect", action)
    else if go = "replace" then
        if m.stack.Count() > 0 then pop()
        push(action.place, action)
    else if isMenuPlace(go) then
        ' (After connecting or picking who's watching: a fresh start there.)
        clearStack()
        if go = "home" and m.menuScreen <> invalid then m.menuScreen.resumed = true
        showMenuScreen(go)
        if go = "search" and text(action.query) <> "" then m.menuScreen.params = action
    else
        push(go, action)
    end if
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    onMenuScreen = m.stack.Count() = 0 and m.menuScreen <> invalid
    if key = "back" then
        if m.stack.Count() > 0 then
            ' The first screen (finding the computer) can't be backed out of into nothing.
            ' Nor can Who's watching as the app opens: Back leaves the app.
            if m.menuScreen = invalid then return false
            pop()
            return true
        end if
        if onMenuScreen and not m.nav.isInFocusChain() then
            m.nav.setFocus(true)
            return true
        end if
        if onMenuScreen and m.place <> "home" then
            showMenuScreen("home")
            m.nav.setFocus(true)
            return true
        end if
        return false
    end if
    ' Left from a screen's first column opens the menu; right from the menu goes back to the screen.
    if key = "left" and onMenuScreen and not m.nav.isInFocusChain() then
        m.nav.setFocus(true)
        return true
    end if
    if key = "right" and onMenuScreen and m.nav.isInFocusChain() then
        m.menuScreen.setFocus(true)
        return true
    end if
    return false
end function

' The Roku's words in the profile's language (/api/roku/words). The menu and the screen open now
' are drawn again with them; other screens use them when they open.
sub loadWords()
    api("/api/roku/words", {}, "onWords")
end sub

sub onWords(event as Object)
    answer = event.getData()
    if not answer.ok or answer.data = invalid then return
    words = answer.data.words
    if type(words) <> "roAssociativeArray" then words = {}
    m.global.words = words
    m.nav.words = words
    if m.menuScreen <> invalid and m.place <> invalid and m.menuScreenGroup.visible then
        place = m.place
        m.place = ""
        showMenuScreen(place)
    end if
end sub
