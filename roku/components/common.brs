' Shared by the screens: asking Catalog on the computer for things, and what it needs to know
' about this Roku.

' Asks Catalog for `path` (with `query`, a set of names and values). An ApiTask does the asking,
' off the screen's thread; when it answers, `callback` (a sub on this screen) is called with the
' task's response: { ok, code, data, signIn }.
function api(path as String, query as Object, callback as String, method = "GET" as String, body = invalid as Dynamic) as Object
    task = CreateObject("roSGNode", "ApiTask")
    task.request = { server: m.global.server, headers: catalogHeaders(), path: path, query: query, method: method, body: body }
    task.observeField("response", callback)
    task.control = "RUN"
    if m.tasks = invalid then m.tasks = []
    ' (Kept, so it isn't thrown away before it answers.)
    m.tasks.Push(task)
    if m.tasks.Count() > 20 then m.tasks.Shift()
    return task
end function

' Ignore replies from requests superseded by a newer search, episode or caption choice.
function isCurrentRequest(event as Object, task as Dynamic) as Boolean
    return task <> invalid and event.getRoSGNode().isSameNode(task)
end function

' What Catalog needs from this Roku with every request: that it's a TV, whose profile is
' watching, and the PIN's sign-in if there is one.
function catalogHeaders() as Object
    cookie = "catalog_profile=" + m.global.profile.ToStr()
    if m.global.token <> "" then cookie = cookie + "; catalog_auth=" + m.global.token
    if m.rokuVideo = invalid then m.rokuVideo = rokuVideo()
    return { "User-Agent": "CatalogTV/1.0 (Roku)", "Cookie": cookie, "X-Roku-Video": m.rokuVideo }
end function

' What this Roku can show, for Catalog to give it only qualities it plays ("1080,60": the screen's
' height, and the most frames a second at 1080p). Held at one it couldn't, a replay wouldn't start.
function rokuVideo() as String
    info = CreateObject("roDeviceInfo")
    mode = info.GetVideoMode()
    height = 0
    digits = CreateObject("roRegex", "^(\d+)", "")
    found = digits.Match(mode)
    if found.Count() > 1 then height = found[1].ToInt()
    if height <= 0 then height = 1080
    fps = 30
    answer = info.CanDecodeVideo({ Codec: "mpeg4 avc", Profile: "high", Level: "4.2" })
    if answer <> invalid and answer.result = true then fps = 60
    return height.ToStr() + "," + fps.ToStr()
end function

' The same, as a video asks with them ("Name:Value"), plus any of its own.
function videoHeaders(extra as Object) as Object
    headers = catalogHeaders()
    list = ["User-Agent:" + headers["User-Agent"], "X-Roku-Video:" + headers["X-Roku-Video"]]
    if extra <> invalid then
        for each line in extra
            list.Push(line)
        end for
    end if
    return list
end function

' Video headers go to every host in a playlist. Attach profile/PIN cookies only to Catalog.
function videoCookies() as Object
    host = CreateObject("roRegex", "^https?://(\[[^\]]+\]|[^/:]+)", "i").Match(m.global.server)
    if host.Count() < 2 then return []
    domain = host[1]
    if Left(domain, 1) = "[" then domain = Mid(domain, 2, Len(domain) - 2)
    prefix = "dom=" + domain + ";path=/;name="
    cookies = [prefix + "catalog_profile;val=" + m.global.profile.ToStr() + ";"]
    if m.global.token <> "" then cookies.Push(prefix + "catalog_auth;val=" + m.global.token + ";")
    return cookies
end function

' Any value as text (numbers too).
function text(value as Dynamic) as String
    if value = invalid then return ""
    valueType = type(value)
    if valueType = "String" or valueType = "roString" then return value
    return value.ToStr()
end function

' A whole number, or 0 when there's none.
function number(value as Dynamic) as Integer
    if value = invalid then return 0
    return Int(value)
end function

' A content item with Catalog's own fields on it.
function contentItem(fields as Object) as Object
    node = CreateObject("roSGNode", "ContentNode")
    node.addFields(fields)
    return node
end function

' Where a tile's OK goes (its `go`, from /api/roku/rows): a title's page, or the player.
function actionFor(go as Object) as Object
    if go.place = "title" then return { go: "title", source: go.source, sourceId: go.sourceId }
    if go.place = "replay" then return { go: "play", replay: go.replay, label: go.label }
    if go.place = "search" then return { go: "search", query: text(go.query) }
    return { go: "play", title: go.title, type: go.type, year: text(go.year), tmdb: text(go.tmdb), season: number(go.season), episode: number(go.episode) }
end function

' The remote's * on a tile: what it offers (its `actions`, as the Fire TV's menu button), in a
' box. Picking one makes its calls one after another, then the screen loads again (`resumed`).
sub showActions(title as String, actions as Object)
    if actions = invalid or actions.Count() = 0 then return
    m.tileActions = actions
    labels = []
    for each one in actions
        labels.Push(loc(text(one.label)))
    end for
    dialog = CreateObject("roSGNode", "StandardMessageDialog")
    dialog.title = title
    dialog.buttons = labels
    dialog.observeField("buttonSelected", "onTileAction")
    m.actionsDialog = dialog
    m.top.getScene().dialog = dialog
end sub

sub onTileAction()
    chosen = m.tileActions[m.actionsDialog.buttonSelected]
    m.actionsDialog.close = true
    m.pendingCalls = []
    for each call in chosen.calls
        m.pendingCalls.Push(call)
    end for
    nextTileCall()
end sub

sub nextTileCall()
    if m.pendingCalls.Count() = 0 then
        m.top.resumed = true
        return
    end if
    call = m.pendingCalls.Shift()
    api(call.path, {}, "onTileCallDone", call.method, call.body)
end sub

sub onTileCallDone()
    nextTileCall()
end sub

' A setting kept on this Roku (registry): on/off as "1"/"0", anything else as it is.
sub keepSetting(name as String, value as Dynamic)
    saved = CreateObject("roRegistrySection", "catalog")
    if type(value) = "Boolean" or type(value) = "roBoolean" then
        if value then saved.Write(name, "1") else saved.Write(name, "0")
    else
        saved.Write(name, text(value))
    end if
    saved.Flush()
end sub

' This Roku app's version as one number (major, minor, build: 1.2.3 is 10203), from its manifest,
' to tell whether the computer has a newer one (/api/roku/hello `rokuApp`).
function appVersion() as Integer
    manifest = ReadAsciiFile("pkg:/manifest")
    parts = { major: 0, minor: 0, build: 0 }
    for each line in manifest.Split(Chr(10))
        line = line.Trim()
        if Left(line, 14) = "major_version=" then parts.major = Mid(line, 15).ToInt()
        if Left(line, 14) = "minor_version=" then parts.minor = Mid(line, 15).ToInt()
        if Left(line, 14) = "build_version=" then parts.build = Mid(line, 15).ToInt()
    end for
    return parts.major * 10000 + parts.minor * 100 + parts.build
end function

' A line of the Roku's own words in the profile's language (Settings → Language on the computer,
' sent by /api/roku/words once the Roku knows who's watching). Spaces and a colon at either end
' are kept as they were; a line the computer has no words for stays English.
function loc(s as String) as String
    words = m.global.words
    if words = invalid or s = "" then return s
    if words.Count() = 0 then return s
    core = s.Trim()
    if core = "" then return s
    at = Instr(1, s, core)
    lead = Left(s, at - 1)
    trail = Mid(s, at + Len(core))
    found = words.Lookup(core)
    if found = invalid and Right(core, 1) = ":" then
        found = words.Lookup(Left(core, Len(core) - 1))
        if found <> invalid then found = found + ":"
    end if
    if found = invalid and Right(core, 1) = "(" then
        found = words.Lookup(Left(core, Len(core) - 1).Trim())
        if found <> invalid then found = found + " ("
    end if
    if found = invalid then return s
    return lead + found + trail
end function

' The fixed words in a screen's layout file (its Labels' text), in the profile's language: called
' at the end of each screen's init.
sub translateLabels(node as Object)
    if node = invalid then return
    if node.subtype() = "Label" then node.text = loc(node.text)
    for i = 0 to node.getChildCount() - 1
        translateLabels(node.getChild(i))
    end for
end sub
