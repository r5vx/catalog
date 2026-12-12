sub init()
    m.items = m.top.findNode("items")
    m.backing = m.top.findNode("backing")
    m.dim = m.top.findNode("dim")
    m.logoDot = m.top.findNode("logoDot")
    m.logoWord = m.top.findNode("logoWord")
    m.at = 2
    build()
    m.top.observeField("focusedChild", "onFocus")
end sub

' Opening, it starts on the place you're on (as the Fire TV's does).
sub onFocus()
    open = m.top.hasFocus()
    if open and not m.top.open then
        list = places()
        for i = 0 to list.Count() - 1
            if list[i].place = m.top.current then m.at = i
        end for
    end if
    m.top.open = open
end sub

' The places, in the Fire TV's order (the first: who's watching, its initial on their color).
function places() as Object
    return [
        { place: "profiles", label: m.top.who, icon: "" },
        { place: "search", label: loc("Search"), icon: "search" },
        { place: "home", label: loc("Home"), icon: "home" },
        { place: "movies", label: loc("Movies"), icon: "movie" },
        { place: "tv", label: loc("TV Shows"), icon: "tv" },
        { place: "anime", label: loc("Anime"), icon: "anime" },
        { place: "library", label: loc("My Library"), icon: "library" },
        { place: "live", label: loc("Live TV"), icon: "live" },
        { place: "youtube", label: loc("YouTube"), icon: "youtube" },
        { place: "settings", label: loc("Settings"), icon: "settings" }
    ]
end function

sub build()
    if m.items = invalid then return
    c = lookPalette()
    m.items.removeChildrenIndex(m.items.getChildCount(), 0)
    ' Each row's own name and icon, kept here: findNode searches the whole menu, not just one row,
    ' so it always found the first row's, and the other names never hid when the menu narrowed.
    m.labels = []
    m.icons = []
    y = 0
    for each one in places()
        row = m.items.createChild(loc("Group"))
        row.translation = [0, y]
        back = row.createChild(loc("Poster"))
        back.uri = "pkg:/images/pill.9.png"
        back.width = 400
        back.height = 76
        back.translation = [-12, -14]
        back.visible = false
        if one.icon = "" then
            ' Who's watching: their initial on their color.
            face = row.createChild(loc("Rectangle"))
            face.width = 48
            face.height = 48
            face.color = c.accent
            if m.top.whoColor <> "" then face.color = m.top.whoColor
            initial = row.createChild(loc("Label"))
            initial.width = 48
            initial.height = 48
            initial.horizAlign = "center"
            initial.vertAlign = "center"
            initial.font = lookFont(loc("MediumBold"), c.textSize)
            initial.color = c.accentInk
            name = one.label
            if name = "" then name = loc("Me")
            initial.text = UCase(Left(name, 1))
            icon = invalid
        else
            icon = row.createChild(loc("Poster"))
            icon.uri = "pkg:/images/nav_" + one.icon + ".png"
            icon.width = 48
            icon.height = 48
        end if
        label = row.createChild(loc("Label"))
        label.text = one.label
        if one.icon = "" and one.label = "" then label.text = loc("Who's watching")
        label.translation = [76, 4]
        label.font = lookFont(loc("MediumBold"), c.textSize)
        m.labels.Push(label)
        m.icons.Push(icon)
        y = y + 92
    end for
    paint()
end sub

' Open or narrow; the place you're on in the accent color; the highlighted one white.
sub paint()
    c = lookPalette()
    m.backing.blendColor = c.paper
    m.logoDot.blendColor = c.accent
    m.logoWord.blendColor = c.ink
    open = m.top.open
    if open then
        m.backing.uri = "pkg:/images/nav_open.png"
        m.backing.width = 600
    else
        m.backing.uri = "pkg:/images/nav_closed.png"
        m.backing.width = 160
    end if
    m.dim.visible = open
    m.logoDot.visible = not open
    m.logoWord.visible = open
    list = places()
    for i = 0 to m.items.getChildCount() - 1
        row = m.items.getChild(i)
        back = row.getChild(0)
        label = m.labels[i]
        icon = m.icons[i]
        highlighted = open and i = m.at
        color = c.soft
        if list[i].place = m.top.current then color = c.accent
        if highlighted then color = c.paper
        back.visible = highlighted
        back.blendColor = c.ink
        if label <> invalid then
            label.visible = open
            label.color = color
        end if
        if icon <> invalid then icon.blendColor = color
    end for
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    count = m.items.getChildCount()
    if key = "down" and m.at < count - 1 then
        m.at = m.at + 1
        paint()
        return true
    else if key = "up" and m.at > 0 then
        m.at = m.at - 1
        paint()
        return true
    else if key = "OK" then
        m.top.chosen = places()[m.at].place
        return true
    end if
    return false
end function
