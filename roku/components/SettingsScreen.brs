sub init()
    bindLook({
        heading: { color: "ink", font: "LargeBold" }
        options: { color: "ink", font: "Medium", focusedFont: "MediumBold" }
        about: { color: "faint", font: "Small" }
    })
    m.options = m.top.findNode("options")
    m.about = m.top.findNode("about")
    m.options.observeField("itemSelected", "onPick")
    m.top.observeField("focusedChild", "onFocus")
    m.looking = false
    translateLabels(m.top)
end sub

sub onFocus()
    if m.top.hasFocus() then m.options.setFocus(true)
end sub

function onOff(on as Boolean) as String
    if on then return loc("On")
    return loc("Off")
end function

sub show()
    who = m.global.profileName
    if who = "" then who = loc("Me")
    sizes = { small: loc("Small"), medium: loc("Medium"), large: loc("Large"), huge: loc("Extra large") }
    size = sizes[m.global.captionSize]
    if size = invalid then size = loc("Medium")
    look = loc("Shadow")
    if m.global.captionBox then look = loc("Dark box")
    m.lines = [
        { label: loc("Who's watching: ") + who, act: "profiles" },
        { label: loc("Captions: ") + onOff(m.global.captions), act: "captions" },
        { label: loc("Auto-timing captions: ") + onOff(m.global.autoTiming), act: "autoTiming" },
        { label: loc("Caption size: ") + size, act: "size" },
        { label: loc("Caption look: ") + look, act: "captionBox" },
        { label: loc("Skip intros, recaps and credits by itself: ") + onOff(m.global.autoSkip), act: "autoSkip" },
        { label: loc("Play the next episode by itself: ") + onOff(m.global.autoplay), act: "autoplay" },
        { label: loc("Look"), act: "look" },
        { label: loc("Change computer"), act: "computer" }
    ]
    m.top.findNode("heading").text = loc("Settings")
    if m.looking then
        m.top.findNode("heading").text = loc("Look")
        prefs = m.global.lookPrefs
        choices = lookChoices()
        m.lines = [{ label: loc("Same as the computer: ") + onOff(prefs.computer), act: "computerLook" }]
        if not prefs.computer then
            m.lines.Push({ label: loc("Background: ") + choices.background[prefs.background], act: "background" })
            m.lines.Push({ label: loc("Accent color: ") + choices.accent[prefs.accent], act: "accent" })
        end if
        m.lines.Push({ label: loc("Text size: ") + choices.textSize[prefs.textSize], act: "textSize" })
        m.lines.Push({ label: loc("Poster size: ") + choices.posterSize[prefs.posterSize], act: "posterSize" })
        m.lines.Push({ label: loc("Banner fade: ") + choices.bannerFade[prefs.bannerFade], act: "bannerFade" })
    end if
    lines = []
    for each line in m.lines
        lines.Push(line.label)
    end for
    content = CreateObject("roSGNode", "ContentNode")
    for each line in lines
        item = content.createChild("ContentNode")
        item.title = line
    end for
    at = m.options.itemFocused
    m.options.content = content
    if m.jumpTo <> invalid then at = m.jumpTo
    m.jumpTo = invalid
    if at >= 0 and at < m.lines.Count() then m.options.jumpToItem = at
    m.about.text = loc("Catalog on ") + m.global.server + Chr(10) + loc("While watching, Down opens the player's menu: captions, their timing and size, the source and the sound.")
    if m.global.rokuOutdated then m.about.text = m.about.text + Chr(10) + loc("A newer version of this app is ready. ") + m.global.rokuAppHow
    if m.looking then
        m.about.text = loc("Press OK to change a choice. These settings are saved on this Roku.")
        if m.global.lookPrefs.computer then
            m.about.text = loc("Uses the computer's theme and accent. Text size, poster size and banner fade are saved on this Roku.")
            if m.global.desktopLook.Count() = 0 then m.about.text = loc("The computer hasn't supplied its look. This Roku's own background and accent are used for now.")
        end if
    end if
end sub

sub toggle(name as String)
    value = not m.global.getField(name)
    m.global.setField(name, value)
    keepSetting(name, value)
    show()
end sub

sub onPick()
    at = m.options.itemSelected
    if at < 0 or at >= m.lines.Count() then return
    act = m.lines[at].act
    if m.looking then
        prefs = m.global.lookPrefs
        if act = "computerLook" then
            prefs.computer = not prefs.computer
        else
            choices = lookChoices()
            prefs[act] = (prefs[act] + 1) mod choices[act].Count()
        end if
        m.global.lookPrefs = prefs
        keepSetting("look", FormatJson(prefs))
        applyLookPrefs(prefs)
        show()
    else if act = "look" then
        m.settingsAt = at
        m.looking = true
        m.jumpTo = 0
        show()
    else if act = "profiles" then
        m.top.action = { go: "profiles" }
    else if act = "size" then
        order = ["small", "medium", "large", "huge"]
        upcoming = "medium"
        for i = 0 to order.Count() - 1
            if order[i] = m.global.captionSize then upcoming = order[(i + 1) mod order.Count()]
        end for
        m.global.captionSize = upcoming
        keepSetting("captionSize", upcoming)
        show()
    else if act <> "computer" then
        toggle(act)
    else
        saved = CreateObject("roRegistrySection", "catalog")
        saved.Delete("server")
        saved.Flush()
        m.global.server = ""
        m.top.action = { go: "connect" }
    end if
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if press and key = "back" and m.looking then
        m.looking = false
        m.jumpTo = m.settingsAt
        show()
        return true
    end if
    return false
end function
