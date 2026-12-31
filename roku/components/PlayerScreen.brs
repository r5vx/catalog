sub init()
    bindLook({
        noteText: { font: "SmallBold" }
        lookPoster1: { blendColor: "ink" }
        skipLabel: { color: "paper", font: "MediumBold" }
        menuPanel: { color: "panel" }
        menuTitle: { color: "ink", font: "MediumBold" }
        menuList: { color: "ink", font: "Small", focusedFont: "SmallBold" }
        menuHint: { color: "soft", font: "Smallest" }
        message: { font: "Medium" }
    })
    m.video = m.top.findNode("video")
    ' Secure (https) video addresses, as Showbox's are: checked against the Roku's own list of
    ' certificates.
    m.video.setCertificatesFile("common:/certs/ca-bundle.crt")
    m.video.initClientCertificates()
    m.waiting = m.top.findNode("waiting")
    m.message = m.top.findNode("message")
    m.spinner = m.top.findNode("spinner")
    m.spinner.poster.uri = "pkg:/images/spinner.png"
    m.skipButton = m.top.findNode("skip")
    m.skipLabel = m.top.findNode("skipLabel")
    m.saver = m.top.findNode("saver")
    m.saver.observeField("fire", "saveProgress")
    m.video.observeField("state", "onState")
    m.video.observeField("position", "onPosition")
    m.plan = invalid
    m.live = invalid
    m.youtube = invalid
    m.captionsBefore = invalid
    m.skips = []
    m.skipped = {}
    m.showing = invalid
    m.retried = false
    m.retryAt = 0

    ' Captions, drawn here (/api/roku/captions).
    m.captionGroup = m.top.findNode("captions")
    m.capBox = m.top.findNode("capBox")
    m.capText = m.top.findNode("capText")
    m.capShadow = m.top.findNode("capShadow")
    m.bufferLimit = m.top.findNode("bufferLimit")
    m.bufferLimit.observeField("fire", "onBufferLimit")
    m.cueTimer = m.top.findNode("cueTimer")
    m.cueTimer.observeField("fire", "showCue")
    m.capPoll = m.top.findNode("capPoll")
    m.capPoll.observeField("fire", "loadCaptions")
    m.note = m.top.findNode("note")
    m.noteBack = m.top.findNode("noteBack")
    m.noteText = m.top.findNode("noteText")
    m.noteTimer = m.top.findNode("noteTimer")
    m.noteTimer.observeField("fire", "hideNote")
    m.cues = []
    m.cueAt = 0
    m.capOptions = []
    m.capPicked = -1
    ' The one picked in the menu (-1: Catalog's choice). Only that one is asked for by name: asking
    ' for the one shown kept auto-timing from trying the next ones once it had heard the copy.
    m.capByHand = -1
    m.capOff = not m.global.captions
    m.capTiming = { state: "off" }
    m.capHand = 0.0
    m.capWaitingBefore = false
    styleCaptions()

    ' The player's menu (Down or *).
    m.menu = m.top.findNode("menu")
    m.menuTitle = m.top.findNode("menuTitle")
    m.menuList = m.top.findNode("menuList")
    m.menuHint = m.top.findNode("menuHint")
    m.menuList.observeField("itemSelected", "onMenuPick")
    m.menuLevel = ""
    m.lastLevel = ""
    m.menuActs = []
    m.wantCopy = invalid
end sub

sub start()
    m.movieSeconds = 0.0
    m.movieMarked = false
    params = m.top.params
    m.seriesId = text(params.tmdb)
    if params.live = true then
        playLive(params)
    else if text(params.replay) <> "" then
        playReplay(params)
    else if text(params.youtube) <> "" then
        playYouTube(params)
    else
        load(text(params.title), text(params.type), text(params.year), number(params.season), number(params.episode), params.fromStart = true)
    end if
end sub

sub showWaiting(words as String)
    m.waiting.visible = true
    ' Only one loading circle: not ours while the Roku's player shows its own (it's loading or
    ' playing something already).
    state = m.video.state
    videoBusy = state = "buffering" or state = "playing" or state = "paused"
    m.spinner.visible = Right(words, 1) = "…" and not videoBusy
    m.message.text = words
end sub

' Tells Catalog this copy isn't playing any more, so what it was downloading ahead stops fetching the rest.
sub leavePlan()
    if m.plan <> invalid and text(m.plan.shareKey) <> "" then api("/api/watch/download-ahead", { copy: text(m.plan.shareKey) }, "ignore", "PATCH")
end sub

' Asks Catalog what to play: the copy, its address, and where to start (/api/roku/play).
sub load(title as String, kind as String, year as String, season as Integer, episode as Integer, fromStart as Boolean, fresh = false as Boolean)
    m.fromStart = fromStart
    m.bufferLimit.control = "stop"
    if not fresh then
        m.retried = false
        m.stalledSource = ""
    end if
    oldPlan = m.plan
    leavePlan()
    sameEpisode = oldPlan <> invalid and text(oldPlan.title) = title and text(oldPlan.type) = kind and text(oldPlan.season) = text(season) and text(oldPlan.episode) = text(episode)
    m.plan = invalid
    m.skipsAsk = invalid
    m.steps = []
    m.saver.control = "stop"
    m.video.control = "stop"
    m.skips = []
    m.skipped = {}
    hideSkip()
    if season > 0 then
        showWaiting(loc("Loading S") + season.ToStr() + " E" + episode.ToStr() + "…")
    else
        showWaiting(loc("Loading…"))
    end if
    m.asking = { title: title, type: kind, year: year, season: season, episode: episode }
    if m.seriesId <> "" then m.asking.tmdb = m.seriesId
    if fresh then m.asking.refresh = "1"
    if m.stalledSource <> "" then m.asking.skipSource = m.stalledSource
    ' A fresh-link or other-source retry is the same episode: a caption picked by hand stays picked.
    if not sameEpisode then
        m.capByHand = -1
        m.capPicked = -1
    end if
    ' A source picked in the menu, for this episode or film only.
    if m.wantCopy <> invalid then
        m.asking.fid = text(m.wantCopy.fid)
        m.asking.copy = text(m.wantCopy.copy)
    end if
    clearCaptions()
    m.planAsk = api("/api/roku/play", m.asking, "onPlan")
    if fresh then showWaiting(loc("Getting a fresh link…"))
end sub

sub onPlan(event as Object)
    if not isCurrentRequest(event, m.planAsk) then return
    m.planAsk = invalid
    m.wantCopy = invalid
    retryAt = m.retryAt
    m.retryAt = 0
    answer = event.getData()
    if not answer.ok or answer.data.error <> invalid then
        problem = loc("That can't be played right now.")
        if answer.ok then problem = answer.data.error
        showWaiting(problem)
        return
    end if
    plan = answer.data
    m.plan = plan
    m.moviePosition = -1
    if plan.tmdbId <> invalid then m.seriesId = text(plan.tmdbId)
    content = CreateObject("roSGNode", "ContentNode")
    content.url = plan.url
    content.streamFormat = plan.format
    content.httpHeaders = videoHeaders(plan.headers)
    content.httpCookies = videoCookies()
    ' Only the top quality, never lower by itself (as on the computer and Fire TV).
    if plan.minBandwidth <> invalid and plan.minBandwidth > 0 then content.MinBandwidth = plan.minBandwidth
    name = plan.title
    if plan.type = "tv" then
        name = name + "  ·  S" + text(plan.season) + " E" + text(plan.episode)
        if plan.episodeName <> "" then name = name + "  ·  " + plan.episodeName
    end if
    if text(plan.warning) <> "" then name = name + "  ·  " + text(plan.warning)
    content.title = name
    ' Preview pictures while fast-forwarding and rewinding: the computer's (/api/roku/bif).
    if plan.bif <> invalid then
        content.HDBifUrl = plan.bif
        content.SDBifUrl = plan.bif
        content.FHDBifUrl = plan.bif
    end if
    ' Where to start: where it was left (or, after a fresh link, where it stopped working).
    if retryAt > 0 then
        content.playStart = retryAt
    else if not m.fromStart and plan.start > 0 then
        content.playStart = plan.start
    end if
    m.japanese = plan.anime = true
    m.played = false
    m.audioPicked = false
    m.skipsAsked = false
    m.video.content = content
    keepFallback(content, text(plan.fallback), plan.qualities)
    ' Captions are drawn here, not by the Roku (its own were in capitals, in its own style).
    if m.captionsBefore = invalid then m.captionsBefore = m.video.globalCaptionMode
    m.video.globalCaptionMode = "Off"
    m.bufferLimit.control = "start"
    m.video.control = "play"
    m.video.setFocus(true)
    m.saver.control = "start"
    ' English captions: on, as everything starts on a TV (Settings turns that off), and always for
    ' anime in Japanese.
    if m.japanese then m.capOff = false
    if not m.capOff and plan.subtitles <> invalid then loadCaptions()
end sub

' ---------------------------------------------------------------- captions

' Their size and look, from Settings (and the menu).
sub styleCaptions()
    sizes = { small: 38, medium: 48, large: 58, huge: 70 }
    size = sizes[text(m.global.captionSize)]
    if size = invalid then size = 48
    for each label in [m.capText, m.capShadow]
        font = CreateObject("roSGNode", "Font")
        font.uri = "font:BoldSystemFontFile"
        font.size = size
        label.font = font
    end for
    m.capShadow.visible = not m.global.captionBox
    m.capBox.visible = false
end sub

sub clearCaptions()
    m.capAsk = invalid
    m.cues = []
    m.cueAt = 0
    m.capOptions = []
    m.capTiming = { state: "off" }
    m.capHand = 0.0
    m.capPoll.control = "stop"
    m.cueTimer.control = "stop"
    m.captionGroup.visible = false
end sub

' The captions for what's playing, timed by the computer (/api/roku/captions).
sub loadCaptions()
    plan = m.plan
    if plan = invalid or m.capOff then return
    query = { title: plan.title, type: plan.type, year: text(plan.year), season: text(plan.season), episode: text(plan.episode), copy: text(plan.copy), from: Int(m.video.position).ToStr() }
    ' Which sound is actually selected (anime starts in Japanese): the computer must hear that
    ' track, not the audio stream's default, when it times captions.
    query.lang = currentTrackLanguage()
    if plan.type = "tv" then query.tmdb = m.seriesId
    if plan.source = "Showbox" then
        query.fid = text(plan.fid)
    else
        query.share = text(plan.shareKey)
    end if
    if m.global.autoTiming then query.auto = "1" else query.auto = "0"
    if m.capByHand >= 0 then query.pick = m.capByHand.ToStr()
    m.capWaitingBefore = text(m.capTiming.state) = "waiting"
    m.capAsk = api("/api/roku/captions", query, "onCaptions")
end sub

sub onCaptions(event as Object)
    if not isCurrentRequest(event, m.capAsk) then return
    answer = event.getData()
    if not answer.ok or m.capOff or answer.data.cues = invalid then return
    data = answer.data
    m.capOptions = data.options
    m.capPicked = data.picked
    m.cues = data.cues
    m.cueAt = 0
    m.capTiming = data.timing
    state = text(m.capTiming.state)
    if state = "waiting" then
        m.capPoll.control = "start"
        showNote(loc("Timing captions to the video…"))
    else if state = "timed" and m.capWaitingBefore then
        showNote(loc("Captions timed to the video"))
    else if state = "nomatch" then
        showNote(loc("These captions don't match this video: press Down to pick others"))
    end if
    if m.cues.Count() > 0 then m.cueTimer.control = "start"
    if m.menu.visible then showMenu(m.menuLevel)
end sub

' The caption for where the video is (moved by the menu's earlier and later).
sub showCue()
    count = m.cues.Count()
    if count = 0 or m.capOff then
        m.captionGroup.visible = false
        return
    end if
    t = m.video.position - m.capHand
    at = m.cueAt
    if at >= count then at = count - 1
    while at > 0 and m.cues[at].s > t
        at = at - 1
    end while
    while at < count - 1 and m.cues[at + 1].s <= t
        at = at + 1
    end while
    m.cueAt = at
    cue = m.cues[at]
    if cue.s <= t and t < cue.e then
        if m.capText.text <> cue.t then
            m.capText.text = cue.t
            m.capShadow.text = cue.t
            if m.global.captionBox then
                size = m.capText.boundingRect()
                m.capBox.width = size.width + 40
                m.capBox.height = size.height + 16
                m.capBox.translation = [960 - (size.width + 40) / 2, 1000 - size.height - 8]
                m.capBox.visible = true
            end if
        end if
        m.captionGroup.visible = true
    else
        m.captionGroup.visible = false
    end if
end sub

sub showNote(words as String)
    m.noteText.text = words
    size = m.noteText.boundingRect()
    width = size.width + 48
    m.noteBack.width = width
    m.noteBack.translation = [960 - width / 2, 48]
    m.noteText.translation = [960 - size.width / 2, 48]
    m.note.visible = true
    m.noteTimer.control = "stop"
    m.noteTimer.control = "start"
end sub

sub hideNote()
    m.note.visible = false
end sub

' What auto-timing is doing, in a few words.
function timingWords() as String
    if not m.global.autoTiming then return loc("Off")
    state = text(m.capTiming.state)
    if state = "timed" then return loc("On, timed")
    if state = "waiting" then return loc("On, timing…")
    if state = "nomatch" then return loc("On, these don't match")
    if state = "unavailable" then return loc("On, can't hear this copy")
    return loc("On")
end function

function handWords() as String
    if m.capHand = 0 then return loc("as timed")
    words = Str(Abs(m.capHand)).Trim()
    if m.capHand > 0 then return words + loc(" s later")
    return words + loc(" s earlier")
end function

' ---------------------------------------------------------------- the menu

sub openMenu()
    m.lastLevel = ""
    showMenu("main")
    m.menu.visible = true
    m.menuList.setFocus(true)
end sub

sub closeMenu()
    m.menu.visible = false
    m.menuLevel = ""
    m.video.setFocus(true)
end sub

' One page of the menu: its lines, and what each does (m.menuActs).
sub showMenu(level as String)
    m.menuLevel = level
    lines = []
    acts = []
    plan = m.plan
    hint = loc("Back closes the menu.")
    if level = "main" then
        m.menuTitle.text = loc("Watching")
        name = loc("Off")
        if not m.capOff then name = loc("On")
        if not m.capOff and m.capPicked >= 0 and m.capPicked < m.capOptions.Count() then name = m.capOptions[m.capPicked].label
        lines.Push(loc("Captions: ") + name)
        acts.Push("captions")
        if not m.capOff then
            lines.Push(loc("Auto-timing: ") + timingWords())
            acts.Push("timing")
            lines.Push(loc("Captions earlier (now ") + handWords() + ")")
            acts.Push("earlier")
            lines.Push(loc("Captions later"))
            acts.Push("later")
            lines.Push(loc("Caption size: ") + sizeName(m.global.captionSize))
            acts.Push("size")
        end if
        if plan <> invalid and plan.copies <> invalid and plan.copies.Count() > 1 then
            lines.Push(loc("Source: ") + copyName())
            acts.Push("source")
        end if
        tracks = m.video.availableAudioTracks
        if tracks <> invalid and tracks.Count() > 1 then
            lines.Push(loc("Sound: ") + trackName(currentTrack()))
            acts.Push("audio")
        end if
        if plan <> invalid and plan.next <> invalid then
            lines.Push(loc("Next episode (S") + text(plan.next.season) + " E" + text(plan.next.episode) + ")")
            acts.Push("next")
        end if
        if plan <> invalid and plan.source <> invalid then hint = loc("Playing from ") + text(plan.source) + ". " + loc("Back closes the menu.")
        if plan <> invalid and text(plan.warning) <> "" then hint = text(plan.warning)
    else if level = "captions" then
        m.menuTitle.text = loc("Captions")
        lines.Push(loc("Off"))
        acts.Push("capOff")
        for i = 0 to m.capOptions.Count() - 1
            mark = ""
            if not m.capOff and i = m.capPicked then mark = "✓ "
            lines.Push(mark + text(m.capOptions[i].label))
            acts.Push("cap" + i.ToStr())
        end for
        if m.capOptions.Count() = 0 then hint = loc("Turn captions on (or wait a moment) to see the ones there are.")
    else if level = "size" then
        m.menuTitle.text = loc("Caption size")
        for each size in ["small", "medium", "large", "huge"]
            mark = ""
            if size = text(m.global.captionSize) then mark = "✓ "
            lines.Push(mark + sizeName(size))
            acts.Push("size:" + size)
        end for
    else if level = "source" then
        m.menuTitle.text = loc("Source")
        for i = 0 to plan.copies.Count() - 1
            copy = plan.copies[i]
            mark = ""
            if isPlaying(copy) then mark = "✓ "
            lines.Push(mark + text(copy.label))
            acts.Push("copy" + i.ToStr())
        end for
        hint = loc("Picks up where you are.")
    else if level = "audio" then
        m.menuTitle.text = loc("Sound")
        tracks = m.video.availableAudioTracks
        for i = 0 to tracks.Count() - 1
            mark = ""
            if text(tracks[i].Track) = currentTrack() then mark = "✓ "
            lines.Push(mark + trackName(text(tracks[i].Track)))
            acts.Push("track" + i.ToStr())
        end for
    end if
    content = CreateObject("roSGNode", "ContentNode")
    for each line in lines
        item = content.createChild("ContentNode")
        item.title = line
    end for
    at = m.menuList.itemFocused
    m.menuList.content = content
    m.menuActs = acts
    if level = m.lastLevel and at > 0 and at < lines.Count() then
        m.menuList.jumpToItem = at
    else
        m.menuList.jumpToItem = 0
    end if
    m.lastLevel = level
    m.menuHint.text = hint
end sub

function sizeName(size as Dynamic) as String
    names = { small: loc("Small"), medium: loc("Medium"), large: loc("Large"), huge: loc("Extra large") }
    name = names[text(size)]
    if name = invalid then return loc("Medium")
    return name
end function

' The copy playing: a Showbox file by its number, another source's by its share key.
function isPlaying(copy as Object) as Boolean
    plan = m.plan
    if text(copy.fid) <> text(plan.fid) then return false
    if plan.source = "Showbox" then return true
    return text(copy.copy) = text(plan.shareKey)
end function

function copyName() as String
    for each copy in m.plan.copies
        if isPlaying(copy) then return text(copy.label)
    end for
    return text(m.plan.source)
end function

function currentTrack() as String
    return text(m.video.currentAudioTrack)
end function

function currentTrackLanguage() as String
    tracks = m.video.availableAudioTracks
    if tracks = invalid then return ""
    cur = currentTrack()
    for each one in tracks
        if text(one.Track) = cur then
            if text(one.Language) <> "" then return text(one.Language)
            return text(one.Name)
        end if
    end for
    return ""
end function

function trackName(track as String) as String
    tracks = m.video.availableAudioTracks
    if tracks = invalid then return loc("Main")
    for each one in tracks
        if text(one.Track) = track then
            name = text(one.Name)
            if name = "" then name = text(one.Language)
            if name = "" then name = loc("Track ") + track
            return name
        end if
    end for
    return loc("Main")
end function

sub onMenuPick()
    at = m.menuList.itemSelected
    if at < 0 or at >= m.menuActs.Count() then return
    act = m.menuActs[at]
    if act = "captions" or act = "size" or act = "source" or act = "audio" then
        showMenu(act)
    else if act = "timing" then
        m.global.autoTiming = not m.global.autoTiming
        keepSetting("autoTiming", m.global.autoTiming)
        loadCaptions()
        showMenu("main")
    else if act = "earlier" then
        m.capHand = m.capHand - 0.5
        showMenu("main")
    else if act = "later" then
        m.capHand = m.capHand + 0.5
        showMenu("main")
    else if act = "next" then
        closeMenu()
        saveProgress()
        m.wantCopy = invalid
        load(m.plan.title, m.plan.type, text(m.plan.year), m.plan.next.season, m.plan.next.episode, false)
    else if act = "capOff" then
        m.capOff = true
        m.capAsk = invalid
        m.capPoll.control = "stop"
        m.captionGroup.visible = false
        showMenu("main")
    else if Left(act, 3) = "cap" then
        m.capOff = false
        m.capPicked = Mid(act, 4).ToInt()
        m.capByHand = m.capPicked
        m.capHand = 0.0
        loadCaptions()
        showMenu("main")
    else if Left(act, 5) = "size:" then
        m.global.captionSize = Mid(act, 6)
        keepSetting("captionSize", m.global.captionSize)
        styleCaptions()
        m.capText.text = ""
        showMenu("main")
    else if Left(act, 4) = "copy" then
        copy = m.plan.copies[Mid(act, 5).ToInt()]
        closeMenu()
        m.wantCopy = copy
        m.retryAt = Int(m.video.position)
        if text(copy.cut) <> text(m.plan.cut) then
            m.movieSeconds = 0.0
            m.retryAt = 0
            m.fromStart = true
        end if
        saveProgress()
        load(m.plan.title, m.plan.type, text(m.plan.year), m.plan.season, m.plan.episode, true)
    else if Left(act, 5) = "track" then
        tracks = m.video.availableAudioTracks
        m.video.audioTrack = tracks[Mid(act, 6).ToInt()].Track
        ' A hand-picked track wins even if the stream starts playing before the first menu closes.
        m.audioPicked = true
        if not m.capOff and m.plan <> invalid and m.plan.subtitles <> invalid then loadCaptions()
        showMenu("main")
    end if
end sub


' A YouTube video: the computer's hidden YouTube player keeps it as it plays, and Catalog hands it
' over as HLS (/api/youtube/play, src/lib/server/youtube.ts). Nothing is saved: YouTube keeps its own.
sub playYouTube(params as Object)
    leavePlan()
    m.plan = invalid
    m.replayPlan = invalid
    m.youtube = params
    showWaiting(loc("Loading ") + text(params.label) + "…")
    m.youtubeAsk = api("/api/youtube/play", { v: params.youtube }, "onYouTube")
end sub

sub onYouTube(event as Object)
    if m.top.closing or not isCurrentRequest(event, m.youtubeAsk) then return
    m.youtubeAsk = invalid
    answer = event.getData()
    if not answer.ok or answer.data.url = invalid then
        problem = loc("This video can't be played right now.")
        if answer.data <> invalid and answer.data.error <> invalid then problem = answer.data.error
        showWaiting(problem)
        return
    end if
    content = CreateObject("roSGNode", "ContentNode")
    content.url = m.global.server + answer.data.url
    content.streamFormat = "hls"
    content.httpHeaders = videoHeaders([])
    content.httpCookies = videoCookies()
    content.title = text(m.youtube.label)
    m.played = false
    m.video.content = content
    m.video.control = "play"
    m.video.setFocus(true)
end sub

' A replay of a past game (/api/live/replay: the first of its versions that plays).
sub playReplay(params as Object)
    leavePlan()
    m.plan = invalid
    m.replayPlan = invalid
    m.replayParams = params
    showWaiting(loc("Loading ") + text(params.label) + "…")
    m.replayAsk = api("/api/live/replay", { id: params.replay }, "onReplay")
end sub

sub onReplay(event as Object)
    if m.top.closing or not isCurrentRequest(event, m.replayAsk) then return
    m.replayAsk = invalid
    answer = event.getData()
    if not answer.ok or answer.data.url = invalid then
        problem = loc("This replay can't be played right now.")
        if answer.ok and answer.data.error <> invalid then problem = answer.data.error
        showWaiting(problem)
        return
    end if
    content = CreateObject("roSGNode", "ContentNode")
    content.url = m.global.server + answer.data.url
    if answer.data.format <> invalid and text(answer.data.format) = "mp4" then
        content.streamFormat = "mp4"
    else
        content.streamFormat = "hls"
    end if
    content.httpHeaders = videoHeaders([])
    content.httpCookies = videoCookies()
    content.title = text(m.replayParams.label)
    ' Where this profile left it, and its place kept as it plays (Continue Watching, Recently watched).
    if answer.data.resumeAt <> invalid and answer.data.resumeAt > 0 then content.playStart = answer.data.resumeAt
    ' Held at its top quality (it dropped to a blurry one now and then by itself).
    if answer.data.minBandwidth <> invalid and answer.data.minBandwidth > 0 then content.MinBandwidth = answer.data.minBandwidth
    keepFallback(content, "", answer.data.qualities)
    replay = answer.data.replay
    m.played = false
    m.replayPlan = { title: text(replay.title), type: "replay", season: 0, episode: 0, poster: text(replay.poster), shareKey: text(replay.id), fid: 0 }
    api("/api/live/watched", {}, "ignore", "POST", { replay: text(m.replayParams.replay), title: text(replay.title), poster: text(replay.poster), sport: text(replay.sport) })
    m.video.content = content
    m.video.control = "play"
    m.video.setFocus(true)
    m.saver.control = "start"
end sub

' A live channel: ask whether its direct URL is MP4 or redirects to HLS, then choose the Roku
' streamFormat before starting the video (a 302 cannot change the format after the player starts).
sub playLive(params as Object)
    leavePlan()
    m.plan = invalid
    m.steps = invalid
    m.live = params
    showWaiting(loc("Loading ") + text(params.channelName) + "…")
    m.liveFormatAsk = api("/api/roku/live-format", { ch: params.channel }, "onLiveFormat")
end sub

sub onLiveFormat(event as Object)
    if m.top.closing or not isCurrentRequest(event, m.liveFormatAsk) then return
    m.liveFormatAsk = invalid
    answer = event.getData()
    if not answer.ok or answer.data = invalid or answer.data.format = invalid then
        showWaiting(loc("That can't be played right now."))
        return
    end if
    content = CreateObject("roSGNode", "ContentNode")
    if text(answer.data.format) = "mp4" then
        content.url = m.global.server + "/api/live/direct?ch=" + text(m.live.channel)
        content.streamFormat = "mp4"
    else
        ' A playlist goes straight to the playlist: no redirect to follow before the first piece.
        content.url = m.global.server + "/api/live/playlist?ch=" + text(m.live.channel)
        content.streamFormat = "hls"
    end if
    content.live = true
    content.httpHeaders = videoHeaders([])
    content.httpCookies = videoCookies()
    content.title = text(m.live.label)
    m.video.content = content
    m.video.control = "play"
    m.video.setFocus(true)
    m.liveNoted = false
    m.played = false
end sub

' A player can stay at 33% without a Video error. Try adaptive playback once,
' then ask Catalog for a different source for this same episode.
sub onBufferLimit()
    if m.top.closing or m.planAsk <> invalid or m.plan = invalid then return
    state = m.video.state
    if state <> "buffering" and state <> "loading" then return
    plan = m.plan
    at = Int(m.video.position)
    if m.steps.Count() > 0 then
        m.steps = [m.steps[m.steps.Count() - 1]]
        if fallBack() then return
    end if
    if m.stalledSource = "" then
        m.stalledSource = plan.source
        m.retryAt = at
        m.wantCopy = invalid
        load(plan.title, plan.type, text(plan.year), plan.season, plan.episode, m.fromStart, true)
        return
    end if
    m.saver.control = "stop"
    m.video.control = "stop"
    showWaiting(loc("That can't be played right now."))
end sub

sub onState()
    if m.planAsk <> invalid or m.top.closing then return
    state = m.video.state
    if state = "playing" or state = "paused" or state = "finished" or state = "error" then m.bufferLimit.control = "stop"
    if state = "buffering" and m.plan <> invalid then m.bufferLimit.control = "start"
    if state = "buffering" then
        ' The Roku's player shows its own loading circle: ours goes, so there aren't two.
        m.waiting.visible = false
    else if state = "playing" then
        m.played = true
        m.waiting.visible = false
        if m.japanese = true and not m.audioPicked then pickJapanese()
        if m.live <> invalid and not m.liveNoted then
            m.liveNoted = true
            api("/api/live/watched", {}, "ignore", "POST", { id: m.live.channel, name: m.live.channelName })
        end if
        if m.plan <> invalid and not m.skipsAsked and m.plan.type = "tv" and m.video.duration > 60 then askSkips()
    else if state = "error" then
        if m.played <> true and fallBack() then return
        if m.live <> invalid then
            showWaiting(loc("This channel can't be played right now. Press * for the game's other channels."))
        else if m.youtube <> invalid then
            showWaiting(loc("The video stopped working (") + m.video.errorMsg + "). " + loc("Press Back, and try again."))
        else if not m.retried and m.plan <> invalid then
            ' Stopped working: a fresh link, from where it was (once).
            plan = m.plan
            m.retried = true
            m.retryAt = Int(m.video.position)
            m.wantCopy = { fid: plan.fid, copy: plan.shareKey }
            load(plan.title, plan.type, text(plan.year), plan.season, plan.episode, false, true)
        else
            showWaiting(loc("The video stopped working (") + m.video.errorMsg + "). " + loc("Press Back, and try again."))
        end if
    else if state = "finished" then
        ' "Finished" without ever playing is a video the Roku couldn't play: it used to go on to the
        ' next episode, or back out of a film, without a word (2026-11-08).
        if m.played <> true then
            if fallBack() then return
            showWaiting(loc("This video wouldn't play on the Roku (") + text(m.video.errorMsg) + "). " + loc("Press Back, and try again."))
            return
        end if
        finished()
    end if
end sub

sub ignore()
end sub

' Anime starts in Japanese, as in Catalog's player (a Showbox copy often has the English dub too).
sub pickJapanese()
    m.audioPicked = true
    tracks = m.video.availableAudioTracks
    if tracks <> invalid then
        for each track in tracks
            language = LCase(text(track.Language))
            if language = "jpn" or language = "ja" or Instr(1, LCase(text(track.Name)), "japan") > 0 then
                m.video.audioTrack = track.Track
                exit for
            end if
        end for
    end if
    ' The first caption ask went out before the sound was switched; ask again for the chosen track.
    if not m.capOff and m.plan <> invalid and m.plan.subtitles <> invalid then loadCaptions()
end sub

' Intro, recap and credits (/api/roku/skips: the same as Catalog's player has them).
sub askSkips()
    m.skipsAsked = true
    plan = m.plan
    m.skipsAsk = api("/api/roku/skips", { title: plan.title, year: text(plan.year), season: plan.season, episode: plan.episode, overall: plan.overall, duration: Int(m.video.duration), fid: plan.fid, copy: plan.copy }, "onSkips")
end sub

sub onSkips(event as Object)
    if not isCurrentRequest(event, m.skipsAsk) then return
    answer = event.getData()
    if answer.ok then m.skips = answer.data.segments
end sub

' Count only continuous playback, as in the web player.
sub trackMovie(at as Float)
    if m.movieMarked or m.plan.libraryEntryId = invalid then return
    if m.video.state <> "playing" then
        m.moviePosition = -1
        return
    end if
    elapsed = at - m.moviePosition
    if m.moviePosition >= 0 and elapsed > 0 and elapsed < 3 then m.movieSeconds = m.movieSeconds + elapsed
    m.moviePosition = at
    length = m.video.duration
    if length < 600 or at < length * 0.95 or m.movieSeconds < length * 0.7 then return
    m.movieMarked = true
    api("/api/entries", {}, "ignore", "PATCH", { id: m.plan.libraryEntryId, action: "complete", fromPlayback: true })
end sub

' As Catalog's player on a TV: an intro, a recap or the credits skipped by themselves (unless the story
' goes on over the song), the last credits going on to the next episode; otherwise a Skip button.
sub onPosition()
    at = m.video.position
    if m.plan <> invalid and m.plan.type = "movie" then trackMovie(at)
    if m.skips = invalid or m.skips.Count() = 0 or m.video.state <> "playing" then return
    segment = invalid
    for each one in m.skips
        if at >= one.start and at < one.end - 1 then segment = one
    end for
    if segment = invalid then
        hideSkip()
        return
    end if
    key = segment.type + text(segment.start)
    canSkipItself = segment.mixed <> true
    if m.global.autoSkip and canSkipItself and not m.skipped.DoesExist(key) then
        m.skipped[key] = true
        skipPast(segment)
        return
    end if
    ' (Another part straight after the one shown: its own button.)
    if m.showing = invalid or m.showing.start <> segment.start then showSkip(segment)
end sub

sub skipPast(segment as Object)
    hideSkip()
    plan = m.plan
    if segment.type = "credits" and segment.end >= m.video.duration - 20 and plan <> invalid and plan.next <> invalid and m.global.autoplay then
        saveProgress()
        load(plan.title, plan.type, text(plan.year), plan.next.season, plan.next.episode, false)
        return
    end if
    ' An intro or recap lands on its last second, as on the computer (the story's first words weren't cut off),
    ' unless another part starts right there (Hawkeye S1E5's recap after its intro): its Skip shows at once.
    nextPart = false
    if m.skips <> invalid then
        for each one in m.skips
            if one.start >= segment.end - 0.5 and one.start <= segment.end + 0.5 and one.start > segment.start then nextPart = true
        end for
    end if
    if segment.type = "credits" or nextPart then
        m.video.seek = segment.end
    else
        m.video.seek = segment.end - 1
    end if
end sub

sub showSkip(segment as Object)
    m.showing = segment
    words = { intro: loc("Skip intro"), recap: loc("Skip recap"), credits: loc("Skip credits") }
    m.skipLabel.text = words[segment.type]
    m.skipButton.visible = true
    ' (OK is the button's while it shows; the Roku's player has the rest back after.)
    m.top.setFocus(true)
end sub

sub hideSkip()
    if m.showing = invalid then return
    m.showing = invalid
    m.skipButton.visible = false
    if m.top.isInFocusChain() then m.video.setFocus(true)
end sub

' The end: its place saved as finished, then the next episode if there is one and it's wanted.
sub finished()
    saveProgress()
    plan = m.plan
    ' Watched to the end: what the computer downloaded of it ahead can go (7Movies, Movy).
    if plan <> invalid and (plan.source = "Movy" or plan.source = "7Movies") then
        api("/api/watch/download-ahead", { copy: plan.shareKey }, "ignore", "DELETE")
    end if
    if plan = invalid then
        m.top.action = { go: "back" }
        return
    end if
    if plan.next <> invalid and m.global.autoplay then
        load(plan.title, plan.type, text(plan.year), plan.next.season, plan.next.episode, false)
    else
        ' The last episode there is: caught up (it comes back when a new one is out).
        if plan.type = "tv" and plan.next = invalid then api("/api/watch/caught-up", {}, "ignore", "POST", { title: plan.title, year: text(plan.year), season: plan.season, episode: plan.episode })
        m.top.action = { go: "back" }
    end if
end sub

' Where it's got to, as Catalog's player saves it (Continue Watching, the episode ticks).
sub saveProgress()
    plan = m.plan
    if plan = invalid then plan = m.replayPlan
    if plan = invalid then return
    at = m.video.position
    length = m.video.duration
    if at < 5 or length <= 0 then return
    if m.video.state = "finished" then at = length
    api("/api/watch/progress", {}, "ignore", "POST", {
        title: plan.title, type: plan.type, season: plan.season, episode: plan.episode,
        currentTime: at, duration: length, posterUrl: plan.poster, shareKey: plan.shareKey, fid: plan.fid,
        tmdbId: plan.tmdbId, year: plan.year
    })
end sub

sub onClosing()
    m.bufferLimit.control = "stop"
    saveProgress()
    leavePlan()
    ' No answer still on its way may start playing or open a dialog once the player is closing.
    m.planAsk = invalid
    m.capAsk = invalid
    m.skipsAsk = invalid
    m.liveFormatAsk = invalid
    m.youtubeAsk = invalid
    m.replayAsk = invalid
    m.gameAsk = invalid
    m.saver.control = "stop"
    m.cueTimer.control = "stop"
    m.capPoll.control = "stop"
    m.noteTimer.control = "stop"
    m.video.control = "stop"
    if m.captionsBefore <> invalid then m.video.globalCaptionMode = m.captionsBefore
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    ' The menu: Back closes it (a page inside it goes back to the first); the list has the rest.
    if m.menu.visible then
        if key = "back" or key = "left" then
            if m.menuLevel <> "main" and m.menuLevel <> "" then
                showMenu("main")
            else
                closeMenu()
            end if
            return true
        end if
        if key = "options" then
            closeMenu()
            return true
        end if
        return false
    end if
    ' The Skip button: OK presses it; anything else hands the remote back to the player.
    if m.showing <> invalid then
        if key = "OK" then
            m.skipped[m.showing.type + text(m.showing.start)] = true
            skipPast(m.showing)
            return true
        end if
        if key = "play" then
            if m.video.state = "paused" then m.video.control = "resume" else m.video.control = "pause"
            return true
        end if
        if key <> "back" then
            m.video.setFocus(true)
            return false
        end if
    end if
    ' * on a game: its other channels.
    if key = "options" and m.live <> invalid and text(m.live.game) <> "" then
        m.gameAsk = api("/api/live/game", { id: m.live.game }, "onGame")
        return true
    end if
    ' Down (or *) on a film or an episode: the player's menu, as on the Fire TV.
    if (key = "down" or key = "options") and m.plan <> invalid and m.live = invalid then
        openMenu()
        return true
    end if
    return false
end function

sub onGame(event as Object)
    if m.top.closing or not isCurrentRequest(event, m.gameAsk) then return
    m.gameAsk = invalid
    answer = event.getData()
    if not answer.ok or answer.data.game = invalid then return
    m.channels = answer.data.game.channels
    names = []
    for each channel in m.channels
        names.Push(channel.name)
        if names.Count() = 10 then exit for
    end for
    dialog = CreateObject("roSGNode", "StandardMessageDialog")
    dialog.title = loc("Watch on")
    dialog.message = [answer.data.game.title]
    dialog.buttons = names
    dialog.observeField("buttonSelected", "onChannel")
    m.dialog = dialog
    m.top.getScene().dialog = dialog
end sub

sub onChannel()
    if m.top.closing then return
    channel = m.channels[m.dialog.buttonSelected]
    m.dialog.close = true
    m.video.control = "stop"
    playLive({ channel: channel.id, channelName: channel.name, game: m.live.game, label: m.live.label })
end sub

' ---------------------------------------------------------------- a quality it can play

' Held at its best quality (MinBandwidth), or Showbox's one quality: if it won't start there (a
' 1080p 60-frame replay: "an unexpected problem (but not server timeout or HTTP error)",
' 2026-11-08), it's started again where it was, a quality lower each time (`qualities`, best first,
' from Catalog), then left to choose for itself; Showbox's, at its playlist with all its qualities.
sub keepFallback(content as Object, url as String, qualities as Dynamic)
    m.steps = []
    held = content.MinBandwidth <> invalid and content.MinBandwidth > 0
    if url <> "" then
        m.steps.Push({ url: url, min: 0 })
    else if held then
        if qualities <> invalid then
            for i = 1 to qualities.Count() - 1
                m.steps.Push({ url: content.url, min: qualities[i] })
            end for
        end if
        m.steps.Push({ url: content.url, min: 0 })
    end if
    m.stepFrom = { format: content.streamFormat, headers: content.httpHeaders, cookies: content.httpCookies, title: content.title, live: content.live = true, bif: content.HDBifUrl, start: content.playStart }
end sub

function fallBack() as Boolean
    if m.steps = invalid or m.steps.Count() = 0 then return false
    lower = m.steps.Shift()
    one = m.stepFrom
    content = CreateObject("roSGNode", "ContentNode")
    content.url = lower.url
    content.streamFormat = one.format
    content.httpHeaders = one.headers
    content.httpCookies = one.cookies
    content.title = one.title
    ' Just that quality (MaxBandwidth too, or it could go back up to the one that wouldn't play).
    if lower.min > 0 then
        content.MinBandwidth = lower.min
        content.MaxBandwidth = lower.min + 1
    end if
    if one.live then content.live = true
    if one.bif <> invalid and one.bif <> "" then
        content.HDBifUrl = one.bif
        content.SDBifUrl = one.bif
        content.FHDBifUrl = one.bif
    end if
    at = Int(m.video.position)
    if at > 0 then content.playStart = at
    if at <= 0 and one.start > 0 then content.playStart = one.start
    m.played = false
    m.video.control = "stop"
    m.video.content = content
    if m.plan <> invalid then m.bufferLimit.control = "start"
    m.video.control = "play"
    return true
end function
