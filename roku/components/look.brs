function lookChoices() as Object
    return {
        background: [loc("Normal"), loc("Darker"), loc("Black")],
        accent: [loc("Catalog pink"), loc("Rose"), loc("Purple"), loc("Blue"), loc("Teal"), loc("Green"), loc("Amber")],
        textSize: [loc("Small"), loc("Normal"), loc("Large")],
        posterSize: [loc("Small"), loc("Normal"), loc("Large")],
        bannerFade: [loc("Low"), loc("Normal"), loc("High")]
    }
end function

sub initLook(saved as Object)
    prefs = { computer: false, background: 0, accent: 0, textSize: 1, posterSize: 1, bannerFade: 1 }
    stored = invalid
    if saved.Exists("look") then stored = ParseJson(saved.Read("look"))
    if type(stored) = "roAssociativeArray" then
        choices = lookChoices()
        for each name in choices
            index = stored[name]
            if type(index) = "Integer" or type(index) = "roInt" then
                if index >= 0 and index < choices[name].Count() then prefs[name] = index
            end if
        end for
        prefs.computer = stored.computer = true
    end if
    m.global.addFields({ lookPrefs: prefs, desktopLook: {}, look: localLook(prefs) })
end sub

function localLook(prefs as Object) as Object
    backgrounds = [
        ["#111614", "#181f1c", "#1f2724", "#0c100e", "#3c4a43"],
        ["#090c0b", "#111614", "#181f1c", "#050706", "#313c36"],
        ["#000000", "#0a0a0a", "#151515", "#000000", "#323232"]
    ]
    accents = ["#e994c2", "#f080a6", "#b19aff", "#83b6ff", "#5fd5c5", "#8bcc91", "#ffc366"]
    bg = backgrounds[prefs.background]
    return {
        paper: rgba(bg[0]), surface: rgba(bg[1]), card: rgba(bg[2]), sunk: rgba(bg[3]), rule: rgba(bg[4]),
        ink: "0xE7EDE9FF", soft: "0xA3B0A8FF", faint: "0x75837BFF",
        accent: rgba(accents[prefs.accent]), accentInk: "0x141414FF", panel: rgba(bg[1], "EE"),
        textSize: prefs.textSize, posterSize: prefs.posterSize, bannerFade: prefs.bannerFade
    }
end function

function rgba(hex as String, alpha = "FF" as String) as String
    return "0x" + UCase(Mid(hex, 2)) + alpha
end function

sub applyLookPrefs(prefs as Object)
    look = localLook(prefs)
    desktop = m.global.desktopLook
    if prefs.computer and desktop.Count() > 0 then
        names = { paper: "paper", surface: "surface", card: "surface-2", sunk: "sunk", rule: "rule-firm", ink: "ink", soft: "ink-soft", faint: "ink-faint", accent: "accent", accentInk: "accentInk" }
        validHex = CreateObject("roRegex", "^#[0-9a-f]{6}$", "i")
        for each key in names
            hex = text(desktop[names[key]])
            if validHex.IsMatch(hex) then look[key] = rgba(hex)
        end for
        look.panel = Left(look.surface, 8) + "EE"
    end if
    m.global.look = look
end sub

sub readDesktopLook(data as Dynamic)
    desktop = {}
    if type(data) = "roAssociativeArray" then desktop = data
    m.global.desktopLook = desktop
    if m.global.lookPrefs.computer then applyLookPrefs(m.global.lookPrefs)
end sub

function lookPalette() as Object
    look = m.global.getField("look")
    if look <> invalid then return look
    return localLook({ background: 0, accent: 0, textSize: 1, posterSize: 1, bannerFade: 1 })
end function

sub bindLook(nodes as Object)
    m.lookNodes = nodes
    m.global.observeFieldScoped("look", "paintLook")
    paintLook()
end sub

sub paintLook()
    c = lookPalette()
    for each id in m.lookNodes
        node = m.top.findNode(id)
        for each field in m.lookNodes[id]
            role = m.lookNodes[id][field]
            if Right(LCase(field), 4) = "font" then
                node.setField(field, lookFont(role, c.textSize))
            else
                node.setField(field, c[role])
            end if
        end for
    end for
end sub

function lookFont(name as String, size as Integer) as Dynamic
    if size = 1 then return "font:" + name + "SystemFont"
    sizes = { Smallest: 20, Small: 26, Medium: 32, Large: 44 }
    bold = Right(name, 4) = "Bold"
    plain = name
    if bold then plain = Left(name, Len(name) - 4)
    base = sizes[plain]
    if base = invalid then return "font:" + name + "SystemFont"
    font = CreateObject("roSGNode", "Font")
    font.uri = "font:SystemFontFile"
    if bold then font.uri = "font:BoldSystemFontFile"
    font.size = Int(base * [0.86, 1.0, 1.14][size])
    return font
end function

function posterDimensions(wide as Integer, tall as Integer) as Object
    factor = [0.82, 1.0, 1.15][lookPalette().posterSize]
    return [Int(wide * factor), Int(tall * factor)]
end function
