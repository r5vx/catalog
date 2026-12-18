sub init()
    bindLook({
        shade: { blendColor: "paper" }
        name: { color: "ink", font: "LargeBold" }
        facts: { color: "soft", font: "Small" }
        barBack: { color: "rule" }
        bar: { color: "accent" }
        left: { color: "soft", font: "Small" }
        about: { color: "ink", font: "Small" }
        status: { color: "faint", font: "Small" }
        rows: { rowLabelColor: "soft", rowLabelFont: loc("SmallBold") }
    })
    m.art = m.top.findNode("art")
    m.name = m.top.findNode("name")
    m.info = m.top.findNode("info")
    m.facts = m.top.findNode("facts")
    m.barBack = m.top.findNode("barBack")
    m.bar = m.top.findNode("bar")
    m.leftLabel = m.top.findNode("left")
    m.about = m.top.findNode("about")
    m.status = m.top.findNode("status")
    m.rows = m.top.findNode("rows")
    m.warm = m.top.findNode("warm")
    m.rows.observeField("rowItemSelected", "onPick")
    m.rows.observeField("rowItemFocused", "onHighlight")
    m.warm.observeField("fire", "warmUp")
    m.again = m.top.findNode("again")
    m.again.observeField("fire", "askAgain")
    m.top.observeField("focusedChild", "onFocus")
    m.title = invalid
    m.seasonData = invalid
    m.more = []
    m.inList = false
    artLook()
    m.global.observeFieldScoped("look", "artLook")
    translateLabels(m.top)
end sub

sub artLook()
    m.art.opacity = [0.8, 0.6, 0.32][lookPalette().bannerFade]
    build()
end sub

sub onFocus()
    if m.top.hasFocus() and m.rows.visible then m.rows.setFocus(true)
end sub

' Opened, or come back to (where it was left has moved on).
sub start()
    params = m.top.params
    if m.title = invalid then m.name.text = text(params.label)
    api("/api/roku/title", { source: params.source, id: params.sourceId }, "onTitle")
end sub

sub onTitle(event as Object)
    answer = event.getData()
    if not answer.ok then
        m.status.text = loc("Catalog couldn't find that just now.")
        return
    end if
    first = m.title = invalid
    m.title = answer.data
    title = m.title
    m.inList = title.inList = true
    m.name.text = title.title
    m.facts.text = title.facts
    m.about.text = text(title.overview)
    if title.backdrop <> invalid then
        m.art.uri = title.backdrop
    else if title.big <> invalid then
        m.art.uri = title.big
    end if
    m.status.text = ""

    ' Under the name: the facts, how far through (and minutes left), what it's about.
    nameSize = m.name.boundingRect()
    y = 90 + nameSize.height + 10
    m.facts.translation = [96, y]
    y = y + 50
    going = title.continuing
    showBar = going <> invalid and going.progress > 0
    m.barBack.visible = showBar
    m.bar.visible = showBar
    m.leftLabel.visible = showBar and going.left <> invalid
    if showBar then
        m.barBack.translation = [96, y + 14]
        progress = going.progress
        if progress < 0.03 then progress = 0.03
        m.bar.width = 300 * progress
        m.bar.translation = [96, y + 14]
        if going.left <> invalid then
            m.leftLabel.text = text(going.left) + " min left"
            m.leftLabel.translation = [420, y]
        end if
        y = y + 50
    end if
    m.about.translation = [96, y]

    if first and title.type = "tv" and title.seasons.Count() > 0 then
        loadSeason(title.season)
    else if title.type = "tv" and m.seasonData <> invalid then
        loadSeason(m.seasonData.season)
    end if
    if first then
        api("/api/recommendations", { source: title.source, id: title.id, title: title.title }, "onMore")
    end if
    build()
end sub

sub loadSeason(season as Integer)
    m.again.control = "stop"
    m.askedSeason = season
    if m.seasonData = invalid then m.status.text = loc("Loading episodes…")
    m.seasonAsk = api("/api/roku/season", { source: m.title.source, id: m.title.id, title: m.title.playTitle, year: m.title.playYear, season: season }, "onSeason")
end sub

' Whether an answer is to the latest season asked for (Catalog may answer another season than
' the one asked, so it's told by its request).
function isLatest(event as Object) as Boolean
    if m.seasonAsk = invalid then return true
    return event.getRoSGNode().isSameNode(m.seasonAsk)
end function

sub onSeason(event as Object)
    answer = event.getData()
    if not answer.ok then return
    ' (A slower answer for a season picked before this one.)
    if not isLatest(event) then return
    m.status.text = ""
    m.seasonData = answer.data
    build()
    ' TMDB's episodes came first: asked again for the player's own numbering, once.
    if answer.data.again = true then m.again.control = "start"
end sub

sub askAgain()
    season = m.askedSeason
    ' (The season Catalog answered with, which may not be the one asked for.)
    if m.seasonData <> invalid then season = m.seasonData.season
    m.seasonAsk = api("/api/roku/season", { source: m.title.source, id: m.title.id, title: m.title.playTitle, year: m.title.playYear, season: season, full: "1" }, "onSeasonAgain")
end sub

sub onSeasonAgain(event as Object)
    answer = event.getData()
    if not answer.ok or answer.data.episodes = invalid or answer.data.episodes.Count() = 0 then return
    if not isLatest(event) then return
    m.seasonData = answer.data
    build()
end sub

sub onMore(event as Object)
    answer = event.getData()
    if not answer.ok then return
    m.more = []
    for each one in answer.data
        if one.more <> true then m.more.Push(one)
    end for
    build()
end sub

' The rows: the buttons; a show's seasons (more than one) and episodes; More like this.
sub build()
    title = m.title
    if title = invalid then return
    focused = m.rows.rowItemFocused
    m.kinds = []
    m.items = []
    content = CreateObject("roSGNode", "ContentNode")
    sizes = []
    heights = []
    labels = []

    ' The buttons.
    buttons = []
    if title.unreleased = true then
        buttons.Push({ label: loc("Not out yet"), act: "" })
    else
        buttons.Push({ label: "▶  " + title.playLabel, act: "play", primary: true })
        if title.continuing <> invalid and title.type = "tv" then buttons.Push({ label: loc("From the start"), act: "start" })
    end if
    if m.inList then buttons.Push({ label: "✓ My List", act: "" }) else buttons.Push({ label: "+ My List", act: "list" })
    addRow(content, "buttons", "", buttons, sizes, heights, labels, [380, 80], 120)

    if m.seasonData <> invalid then
        seasons = m.seasonData.seasons
        if seasons.Count() > 1 then
            chips = []
            for each one in seasons
                chips.Push({ label: loc("Season ") + text(one.number), act: "season", season: one.number })
            end for
            addRow(content, "seasons", "", chips, sizes, heights, labels, [220, 64], 100)
        end if
        episodeSize = posterDimensions(400, 330)
        if m.seasonData.episodes.Count() > 0 then addRow(content, "episodes", loc("Episodes"), m.seasonData.episodes, sizes, heights, labels, episodeSize, episodeSize[1] + 80)
    end if
    moreSize = posterDimensions(180, 270)
    if m.more.Count() > 0 then addRow(content, "more", loc("More like this"), m.more, sizes, heights, labels, moreSize, moreSize[1] + 80)

    m.rows.rowItemSize = sizes
    m.rows.rowHeights = heights
    m.rows.showRowLabel = labels
    m.rows.content = content
    m.rows.visible = true
    if focused <> invalid and focused.Count() = 2 and focused[0] < m.kinds.Count() and focused[1] < m.items[focused[0]].Count() then
        m.rows.jumpToRowItem = focused
    end if
    if m.top.isInFocusChain() then m.rows.setFocus(true)
end sub

sub addRow(content as Object, kind as String, label as String, list as Object, sizes as Object, heights as Object, labels as Object, size as Object, height as Integer)
    row = content.createChild("ContentNode")
    row.title = label
    for each one in list
        if kind = "buttons" then
            item = contentItem({ kind: "button", primary: one.primary = true, progress: 0.0 })
            item.title = one.label
        else if kind = "seasons" then
            item = contentItem({ kind: "chip", selected: one.season = m.seasonData.season, progress: 0.0 })
            item.title = one.label
        else if kind = "episodes" then
            progress = 0.0
            if one.progress <> invalid then progress = one.progress
            line = ""
            if one.available <> true then
                line = loc("Not available")
                if one.airDate <> invalid then line = loc("Out ") + text(one.airDate)
            else if one.runtime <> invalid then
                line = text(one.runtime) + "m"
            end if
            item = contentItem({ kind: "episode", under: text(one.episode) + ". " + text(one.name), progress: progress })
            item.title = text(one.name)
            item.shortDescriptionLine1 = line
            if one.still <> invalid then item.hdPosterUrl = one.still
        else
            note = ""
            if one.watched = true then
                note = loc("Watched")
            else if one.watching = true then
                note = loc("Watching")
            end if
            item = contentItem({ kind: "poster", note: note, progress: 0.0 })
            item.title = one.title
            if one.posterUrl <> invalid then item.hdPosterUrl = one.posterUrl
        end if
        row.appendChild(item)
    end for
    m.kinds.Push(kind)
    m.items.Push(list)
    sizes.Push(size)
    heights.Push(height)
    labels.Push(label <> "")
end sub

' Down into the seasons and episodes: they slide up under the name, as on the Fire TV.
sub onHighlight()
    at = m.rows.rowItemFocused
    if at = invalid or at.Count() < 2 or m.kinds = invalid or at[0] >= m.kinds.Count() then return
    down = at[0] > 0
    m.info.visible = not down
    if down then m.rows.translation = [96, 220] else m.rows.translation = [96, 560]
    m.warm.control = "stop"
    kind = m.kinds[at[0]]
    if (kind = "buttons" and at[1] = 0) or kind = "episodes" then m.warm.control = "start"
end sub

' Resting on Play or an episode: its video is started in the background (as on the Fire TV).
sub warmUp()
    at = m.rows.rowItemFocused
    choice = playChoice(at[0], at[1])
    if choice = invalid then return
    query = { title: choice.title, type: choice.type, nostream: "1", warm: "1", preview: "1" }
    if choice.type = "movie" and m.title.source = "tmdb" then query.tmdb = text(m.title.id)
    if choice.year <> "" then query.year = choice.year
    if choice.type = "tv" and m.title.source = "tmdb" then query.tmdb = text(m.title.showId)
    if choice.season > 0 then
        query.resume_s = choice.season
        query.resume_e = choice.episode
    end if
    api("/api/watch/resolve", query, "onWarm")
end sub

sub onWarm()
end sub

' What a button or an episode plays, or invalid.
function playChoice(row as Integer, column as Integer) as Dynamic
    title = m.title
    kind = m.kinds[row]
    if kind = "buttons" then
        act = m.items[row][column].act
        if act = "play" then
            season = 0
            episode = 0
            if title.continuing <> invalid then
                season = title.continuing.season
                episode = title.continuing.episode
            end if
            return { title: title.playTitle, type: title.type, year: title.playYear, season: season, episode: episode }
        else if act = "start" then
            return { title: title.playTitle, type: title.type, year: title.playYear, season: 0, episode: 0, fromStart: true }
        end if
    else if kind = "episodes" then
        one = m.items[row][column]
        if one.available <> true then return invalid
        return { title: title.playTitle, type: "tv", year: title.playYear, season: m.seasonData.season, episode: one.episode }
    end if
    return invalid
end function

sub onPick()
    at = m.rows.rowItemSelected
    kind = m.kinds[at[0]]
    one = m.items[at[0]][at[1]]
    if kind = "seasons" then
        loadSeason(one.season)
        return
    else if kind = "more" then
        m.top.action = { go: "title", source: one.source, sourceId: one.sourceId, label: one.title }
        return
    else if kind = "buttons" and one.act = "list" then
        m.inList = true
        build()
        api("/api/add", {}, "onWarm", "POST", { source: m.title.source, sourceId: m.title.id, status: "planned" })
        return
    end if
    choice = playChoice(at[0], at[1])
    if choice = invalid then return
    if choice.type = "tv" and m.title.source = "tmdb" then choice.tmdb = text(m.title.showId)
    if choice.type = "movie" and m.title.source = "tmdb" then choice.tmdb = text(m.title.id)
    choice.go = "play"
    m.top.action = choice
end sub
