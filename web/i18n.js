/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartI18n = (() => {
  // English UI copy is also the fallback. Chart and user text belong in values,
  // never in the dictionary or in the initial walk of the static document.
  const sv = {
    "1 nearby sounding · no model depths": "1 djupsiffra nära rutten · modelldjup saknas",
    "1 nearby sounding · model grid ≈ {n} m": "1 djupsiffra nära rutten · modellnät ≈ {n} m",
    "The area around this point extends beyond chart coverage.": "Området runt punkten ligger delvis utanför sjökortet.",
    "No single chart covers the entire route area. Try shorter legs.": "Inget enskilt sjökort täcker hela ruttområdet. Prova kortare etapper.",
    "Collapse route information": "Minimera ruttinformation",
    "Expand route information": "Visa ruttinformation",
    "Aerial imagery": "Flygbilder",
    "Opacity": "Opacitet",
    "Only georeferenced images embedded in the chart are shown.": "Visar enbart georefererade bilder ur sjökortet.",
    "Reading aerial coverage…": "Läser bildtäckning…",
    "No aerial images in this area.": "Inga flygbilder i detta område.",
    "This chart has no supported aerial images.": "Det här sjökortet saknar flygbilder som stöds.",
    "Could not load the aerial images.": "Det gick inte att läsa flygbilderna.",
    "Partial aerial coverage. Gaps show the vector chart.": "Ofullständig bildtäckning. Vektorsjökortet syns i luckorna.",
    "Chart imagery. Coverage and capture dates vary.": "Bilder från sjökortet. Täckning och fotodatum varierar.",
    "Aerial images are hidden during comparison.": "Flygbilder är dolda under jämförelsen.",
    "Use 2D or the 3D surface with relief for aerial images.": "Visa flygbilder i 2D eller i 3D-ytvy med terräng.",
    "Preview in 3D": "Spela upp i 3D",
    "Route preview": "Ruttvisning",
    "End preview": "Avsluta visning",
    "Preview position": "Position i rutten",
    "Playback speed": "Uppspelningsfart",
    "Simulated speed · not for navigation": "Simulerad fart · använd inte för navigering",
    "Pause": "Pausa",
    "Replay": "Spela igen",
    "Play": "Spela",
    "Resume plotting": "Fortsätt rita",
    "Plotting paused. Resume in Routes.": "Ritningen är pausad. Fortsätt under Rutter.",
    "Select the next point.": "Välj nästa punkt.",
    "Choose a different chart to compare.": "Välj ett annat sjökort att jämföra.",
    "Two readable base charts are needed.": "Två läsbara sjökort behövs.",
    "Reading second chart…": "Läser andra sjökortet…",
    "No chart data on the right.": "Sjökortsdata saknas till höger.",
    "Second chart has decoding warnings.": "Det andra sjökortet har avkodningsvarningar.",
    "Could not read the second chart.": "Det gick inte att läsa andra sjökortet.",
    "Tools": "Verktyg",
    "Measure": "Mätning",
    "Measure distance": "Mät avstånd",
    "Stop measuring": "Avsluta mätning",
    "New measurement": "Ny mätning",
    "Choose a start point.": "Välj startpunkt.",
    "Choose the next point.": "Välj nästa punkt.",
    "Total {total} · Last leg {leg} · {bearing}": "Totalt {total} · Senaste etapp {leg} · {bearing}",
    "Continue": "Fortsätt",
    "Undo": "Ångra",
    "Pick points to measure distance and true bearing. The route stays in place.": "Välj punkter för att mäta avstånd och rättvisande kurs. Rutten är kvar.",
    "Compare charts": "Jämför sjökort",
    "Right side": "Höger sida",
    "Compare in 2D": "Jämför i 2D",
    "Drag the divider to compare the same area on two vector charts.": "Dra avdelaren för att jämföra samma område i två vektorsjökort.",
    "Chart divider": "Avdelare mellan sjökort",
    "Stop comparing": "Avsluta jämförelse",
    "Depth profile": "Djupprofil",
    "Model": "Modell",
    "Close depth profile": "Stäng djupprofil",
    "Depth in metres against distance in nautical miles": "Djup i meter längs rutten i sjömil",
    "Position along route": "Position längs rutten",
    "Centre": "Centrera",
    "Chart soundings within 50 m of the route. Gaps are unknown. No minimum depth or safe passage is implied.": "Djupsiffror inom 50 m från rutten. Luckor betyder okänt djup. Profilen visar inte minsta djup eller säker passage.",
    "Model ≈ {n} m": "Modell ≈ {n} m",
    "Loading model…": "Läser modell…",
    "No model depth": "Inget modelldjup",
    "{n} m sounding at {nm} NM · {offset} m off route": "Djupsiffra {n} m vid {nm} M · {offset} m från rutten",
    "No sounding here": "Ingen djupsiffra här",
    "Reading depth model…": "Läser djupmodell…",
    "Detailed chart soundings unavailable.": "Detaljerade djupsiffror saknas.",
    "{count} nearby soundings · no model depths": "{count} djupsiffror nära rutten · modelldjup saknas",
    "{count} nearby soundings · model grid ≈ {n} m": "{count} djupsiffror nära rutten · modellnät ≈ {n} m",
    "Places": "Platser",
    "Saved places": "Sparade platser",
    "Drop a pin": "Sätt ut markör",
    "Search for a place, enter coordinates or choose a point on the chart.": "Sök efter en plats, ange koordinater eller välj en punkt på sjökortet.",
    "Name": "Namn",
    "Note": "Anteckning",
    "Show saved pins": "Visa sparade markörer",
    "Recent places": "Senaste platser",
    "Selections and notes stay in this browser.": "Platser och anteckningar sparas bara i den här webbläsaren.",
    "Clear history": "Rensa historik",
    "Map actions": "Kartverktyg",
    "Save this place": "Spara den här platsen",
    "Choose a point on the chart": "Välj en punkt på sjökortet",
    "Close place": "Stäng plats",
    "Save place": "Spara plats",
    "Copy": "Kopiera",
    "Delete saved place?": "Radera sparad plats?",
    "Local storage is unavailable. Saved places and history need browser storage.": "Lokal lagring är avstängd. Platser och historik kan inte sparas.",
    "Browser storage is full. Remove an old place to save this one.": "Webbläsarens lagring är full. Radera en gammal plats för att spara den här.",
    "Saved places could not be read. They have been left untouched.": "Det gick inte att läsa sparade platser. De har lämnats orörda.",
    "Check the place name, coordinates and note.": "Kontrollera platsnamn, koordinater och anteckning.",
    "The saved place no longer exists.": "Den sparade platsen finns inte längre.",
    "Photos ({n})": "Bilder ({n})",
    "Edit place": "Redigera",
    "Dropped pin": "Egen markör",
    "Delete place {name}": "Radera platsen {name}",
    "Place saved.": "Platsen har sparats.",
    "Coordinates copied.": "Koordinaterna har kopierats.",
    "Copy the coordinates above.": "Kopiera koordinaterna ovan.",
    "{n} nearby hits": "{n} träffar i närheten",
    "Show nearby matches ({n})": "Visa närliggande träffar ({n})",
    "Coordinates · WGS 84": "Koordinater · WGS 84",
    "Place or coordinates…": "Plats eller koordinater…",
    "Passage plan": "Färdplan",
    "Speed in knots": "Fart i knop",
    "Legs and true bearings": "Delsträckor och rättvisande kurser",
    "Leg": "Etapp",
    "°T": "°R",
    "h:min": "h:min",
    "Previous legs": "Föregående delsträckor",
    "Next legs": "Nästa delsträckor",
    "Fit route": "Visa rutten",
    "Export GPX": "Exportera GPX",
    "My routes": "Mina rutter",
    "Route name": "Ruttnamn",
    "Name this route": "Namn på rutten",
    "Save": "Spara",
    "Import GPX": "Importera GPX",
    "Choose a route or track": "Välj rutt eller spår",
    "Open": "Öppna",
    "Saved in this browser. GPX files are read locally. Loaded routes open as editable lines.": "Sparas i den här webbläsaren. GPX-filer läses lokalt. Inlästa rutter går att redigera.",
    "Route details": "Ruttdetaljer",
    "Delete saved route?": "Radera sparad rutt?",
    "Delete": "Radera",
    "Could not read the GPX file.": "Det gick inte att läsa GPX-filen.",
    "The file needs a route or track with at least two points.": "Filen behöver en rutt eller ett spår med minst två punkter.",
    "Invalid coordinates. Use longitude within ±180° and latitude within ±85°.": "Ogiltiga koordinater. Ange longitud inom ±180° och latitud inom ±85°.",
    "A maximum of 2,000 points is supported.": "Högst 2 000 punkter stöds.",
    "Choose a GPX file of at most 2 MiB.": "Välj en GPX-fil på högst 2 MiB.",
    "Enter a route name of 1–100 characters.": "Ange ett ruttnamn på 1–100 tecken.",
    "Enter a speed between 0.1 and 200 knots.": "Ange en fart mellan 0,1 och 200 knop.",
    "Local storage is unavailable. Use GPX export to keep your route.": "Lokal lagring är inte tillgänglig. Exportera rutten som GPX för att spara den.",
    "Browser storage is full. Export as GPX or remove an old route.": "Webbläsarens lagring är full. Exportera som GPX eller radera en gammal rutt.",
    "Saved routes could not be read. They have been left untouched.": "Det gick inte att läsa sparade rutter. De har lämnats orörda.",
    "{distance} NM · {time} h at {speed} kn": "{distance} M · {time} h i {speed} kn",
    "{time} h at {speed} kn": "{time} h i {speed} kn",
    "Choose at least two route points to see travel time.": "Välj minst två ruttpunkter för att se restiden.",
    "Delete route {name}": "Radera rutten {name}",
    "Saved route deleted.": "Den sparade rutten är raderad.",
    "Saved “{name}” in this browser.": "Sparade ”{name}” i den här webbläsaren.",
    "The GPX contains separate routes. Open one at a time.": "GPX-filen innehåller flera rutter. Öppna en i taget.",
    "The route and this view use different charts. Check the source before comparing.": "Rutten och kartvyn använder olika sjökort. Kontrollera källan innan du jämför.",
    "Saved on another chart. Check the route on the selected chart.": "Sparad på ett annat sjökort. Kontrollera rutten mot det valda sjökortet.",
    "Loaded as an editable line. Check the route on the selected chart.": "Inläst som redigerbar linje. Kontrollera rutten mot sjökortet.",
    "Chart changed. Route points kept. Checking chart data…": "Sjökortet har bytts. Ruttpunkterna är kvar. Kontrollerar sjökortsdata…",
    "Chart changed. Points kept. Check the route against the new chart.": "Sjökortet har bytts. Punkterna är kvar. Kontrollera rutten mot det nya sjökortet.",
    "Chart changed. Check the route against the new chart.": "Sjökortet har bytts. Kontrollera rutten mot det nya sjökortet.",
    "Recalculated on the new chart. Check the updated route.": "Omräknad på det nya sjökortet. Kontrollera den uppdaterade rutten.",
    "Recalculation failed. The dashed line is the previous route.": "Omräkningen misslyckades. Den streckade linjen visar den tidigare rutten.",
    "Recalculation failed. Start and destination kept.": "Omräkningen misslyckades. Start och mål är kvar.",
    "Chart unavailable. Route kept without a new check.": "Sjökortet är inte tillgängligt. Rutten är kvar utan ny kontroll.",
    'Find a place': 'Sök plats',
    'Search': 'Sök',
    'Island, harbour, town…': 'Ö, hamn, ort…',
    'Clear search': 'Rensa sökning',
    'Enter a place name. One or two characters match exact names.': 'Skriv ett ortnamn. Ett eller två tecken kräver exakt träff.',
    'Place suggestions': 'Platsförslag',
    'View all results · Enter': 'Visa alla träffar · Enter',
    'Starting…': 'Startar…',
    'Night mode': 'Nattläge',
    'Day mode': 'Dagläge',
    'Switch language': 'Byt språk',
    'Toggle language': 'Byt språk',
    'Switch to English': 'Byt till engelska',
    'Full screen': 'Helskärm',
    'Exit full screen': 'Avsluta helskärmsläge',
    'Map tools': 'Kartverktyg',
    'Layers': 'Lager',
    'Routes': 'Rutter',
    'Photos': 'Bilder',
    'Chart tools': 'Sjökortsverktyg',
    'Resize panel': 'Ändra panelens storlek',
    'Expand panel': 'Visa större panel',
    'Collapse panel': 'Visa mindre panel',
    'Close panel': 'Stäng panelen',
    '← Back to chart settings': '← Tillbaka till sjökortsinställningar',
    'Search results': 'Sökresultat',
    'Place search results': 'Sökträffar för platser',
    'Chart selection': 'Sjökortsval',
    'Select chart': 'Välj sjökort',
    'Chart layers': 'Sjökortslager',
    'Land & coast': 'Land och kust',
    'Depth areas & contours': 'Djupområden och djupkurvor',
    'Soundings': 'Djupsiffror',
    'Navigation marks & features': 'Sjömärken och objekt',
    'Speed limit areas': 'Fartbegränsningar',
    'Speed limit areas warning': 'Varning om fartbegränsningar',
    'Shows identifiable chart speed text and areas. Text markers do not define area boundaries; coverage may be incomplete and limits may be outdated.':
      'Visar de fartangivelser och områden som kan identifieras i sjökortet. Textmarkeringar anger inga områdesgränser. Uppgifter kan saknas och fartgränser kan vara inaktuella.',
    'Experimental speed limits': 'Möjliga fartbegränsningar',
    'Experimental speed limits warning': 'Varning om möjliga fartbegränsningar',
    'Possible areas inferred from chart text inside them. They may be other restrictions; boundaries and limits are unverified.':
      'Möjliga fartområden har tolkats utifrån text i sjökortet. Områdena kan avse andra restriktioner. Gränser och högsta tillåtna fart har inte verifierats.',
    'Unidentified areas': 'Oidentifierade områden',
    'Place names & labels': 'Ortnamn och texter',
    'Extra fishing contours': 'Extra djupkurvor för fiske',
    'Route planning': 'Ruttplanering',
    'Automatic route': 'Automatisk rutt',
    'Plot route': 'Rita rutt',
    'Finish': 'Slutför',
    'Undo point': 'Ångra punkt',
    'Clear': 'Rensa',
    'Obstacle margin': 'Avstånd till hinder',
    'For automatic routes, the grid adds extra clearance.': 'Vid automatisk ruttberäkning ger rutnätet extra marginal.',
    'Harbour photographs': 'Hamnbilder',
    'Aerial photo locations': 'Visa var det finns flygbilder',
    'Photographs appear at camera markers.': 'Kameramarkeringar visar var det finns bilder.',
    'Photographs in this view': 'Bilder i den här vyn',
    'Chart source': 'Källa',
    'User-supplied chart': 'Eget sjökort',
    'Experimental rendering': 'Experimentell visning',
    'Support & limitations': 'Stöd och begränsningar',
    'Symbols are simplified. Light sectors and full chart attributes are not displayed. Depth-area colors have no verified depth legend.':
      'Symbolerna är förenklade. Fyrsektorer och vissa sjökortsuppgifter visas inte. Det är inte verifierat vilka djup områdenas färger motsvarar.',
    'Decoding': 'Avkodning',
    'Waiting for chart data…': 'Väntar på sjökortsdata…',
    'Decoding status': 'Avkodningsstatus',
    'Technical prototype · not for navigation': 'Teknisk prototyp · använd inte för navigering',
    'Chart with pan and zoom': 'Sjökort med panorering och zoom',
    'Chart in 3D perspective: drag to pan, right-drag to rotate and tilt, scroll to zoom':
      'Sjökort i 3D. Dra för att panorera, dra med höger musknapp för att rotera och luta, rulla för att zooma.',
    'Loading chart…': 'Läser in sjökort…',
    'Zoom in': 'Zooma in',
    'Zoom out': 'Zooma ut',
    'Reset view': 'Återställ vyn',
    'Fit chart coverage': 'Visa hela sjökortet',
    'Show my location': 'Visa min position',
    'Follow my boat': 'Följ min båt',
    'Boat tracking': 'Båtens position',
    'Position accuracy': 'Positionens noggrannhet',
    'Speed': 'Fart',
    'Course': 'Kurs',
    'Speed over ground': 'Fart över grund',
    'Course over ground': 'Kurs över grund',
    'Following': 'Följer',
    'Follow boat': 'Följ båten',
    'Pause following': 'Pausa följläget',
    'Map orientation': 'Kartans riktning',
    'North up': 'Norr upp',
    'Course up': 'Kurs upp',
    'Dismiss': 'Stäng',
    'Low accuracy. Waiting for a better position.': 'Låg noggrannhet. Väntar på en säkrare position.',
    'Your position is outside this chart.': 'Din position är utanför sjökortet.',
    'Waiting for a reliable course in motion.': 'Kursen visas när båten rör sig tillräckligt.',
    'Position out of date. Waiting for a new fix.': 'Positionen är för gammal. Väntar på en ny mätning.',
    'Your location': 'Din position',
    'Reset north': 'Visa norr uppåt',
    'Chart perspective': 'Sjökortsvy',
    '3D view': '3D-vy',
    'Terrain display': 'Terrängvisning',
    'Surface': 'Yta',
    'Seabed': 'Botten',
    '3D settings': '3D-inställningar',
    'Close settings': 'Stäng inställningar',
    'Tilt': 'Lutning',
    'Terrain & seabed': 'Terräng och havsbotten',
    'Archipelago scenery': 'Skärgårdsmiljö',
    'Reflections, greenery and stylised houses': 'Speglingar, grönska och stiliserade hus',
    'Paused while aerial images are visible': 'Pausad när flygbilder visas',
    'Rotate with two fingers. Use the slider to tilt.': 'Vrid med två fingrar. Ändra lutningen med reglaget.',
    'Land height': 'Höjdskala för land',
    'Seabed scale': 'Djupskala',
    'Mark DEM gaps in amber': 'Markera luckor i höjdmodellen med gult',
    'Model contours every 5 m, then 10 m below 30 m. Soundings are separate chart values.':
      'Modellens djupkurvor visas var femte meter ned till 30 m och därefter var tionde meter. Djupsiffrorna kommer separat från sjökortet.',
    'Right-drag to rotate and tilt': 'Dra med höger musknapp för att rotera och luta',
    'Set route start here': 'Starta rutten här',
    'Set route destination here': 'Avsluta rutten här',
    'Route information': 'Ruttinformation',
    'Clear route': 'Rensa rutt',
    'nautical miles': 'sjömil',
    'Drag points to adjust your route.': 'Dra punkterna för att justera rutten.',
    'Experimental · Depth and hazards are not verified. Not for navigation.':
      'Experimentell rutt · Djup och faror har inte kontrollerats. Använd inte för navigering.',
    'Scale at the bottom of the view': 'Skala vid vyns nederkant',
    'Heights come from chart DEM where available.': 'Höjder hämtas från sjökortets höjdmodell där den finns.',
    'No chart data in this view': 'Sjökortsdata saknas i den här vyn',
    'Prototype · not for navigation': 'Prototyp · använd inte för navigering',
    'Drag to pan · scroll to zoom': 'Dra för att panorera · rulla för att zooma',
    'Cancel': 'Avbryt',
    'I understand': 'Jag förstår',
    'Harbour photograph': 'Hamnbild',
    'Close photograph': 'Stäng bilden',
    '← Previous': '← Föregående',
    'Zoom photo': 'Förstora bilden',
    'Reload': 'Läs in igen',
    'Next →': 'Nästa →',
    'Photographs of this location': 'Bilder från platsen',

    // Chart selection, progress and warnings from the local chart reader.
    'Reading chart tiles…': 'Läser sjökortsrutor…',
    'Reading speed details…': 'Läser uppgifter om fartområden…',
    'Loading selected chart…': 'Läser in valt sjökort…',
    'Active: {title}': 'Aktivt sjökort: {title}',
    'Showing with limitations': 'Visas med begränsningar',
    'Chart loaded': 'Sjökort inläst',
    'Outside chart coverage.': 'Utanför sjökortets täckning.',
    'No decoding errors in this view': 'Inga avkodningsfel i den här vyn',
    'Could not load chart': 'Kunde inte läsa in sjökortet',
    'Could not load speed detail': 'Kunde inte läsa in fartuppgifter',
    'Error': 'Fel',
    'Automatically selects one supported base chart for this view.': 'Väljer automatiskt ett kompatibelt sjökort för den här vyn.',
    'Partial support — see limitations.': 'Delvis stöd. Se begränsningar.',
    'Chart plane · 2D and 3D perspective': 'Plant sjökort · 2D och 3D-perspektiv',
    'Could not select chart': 'Kunde inte välja sjökort',
    'Could not read chart catalog': 'Kunde inte läsa sjökortskatalogen',
    'All / Auto': 'Alla / Auto',
    '{title} · supplementary layer': '{title} · tilläggslager',
    '{title} · unavailable': '{title} · ej tillgängligt',
    '{title} · supplementary layer · unavailable': '{title} · tilläggslager · ej tillgängligt',
    'Startup error': 'Startfel',
    'Building search index…': 'Bygger sökindex…',
    'Building overview…': 'Skapar översikt…',
    'Building search index and overview…': 'Skapar sökindex och översikt…',
    'Technical prototype; not for navigation.': 'Teknisk prototyp. Använd inte för navigering.',
    '3D terrain and seabed use embedded DEM heights where available; the height scale is adjustable.':
      'Terräng och havsbotten i 3D bygger på sjökortets höjdmodell där den finns. Höjdskalan kan justeras.',
    'Simplified symbols. Light sectors and NET labels are not displayed.':
      'Symbolerna är förenklade. Fyrsektorer och NET-texter visas inte.',
    'Embedded aerial imagery has limited coverage. Dates and positional accuracy are unknown.':
      'Inbyggda flygbilder har begränsad täckning. Datum och lägesnoggrannhet är okända.',
    'Experimental routes do not verify depths, bridge clearance or all hazards.':
      'Experimentella rutter kontrollerar inte djup, segelfri höjd under broar eller alla faror.',
    'Supplementary contours omitted: subdivision limit reached.': 'Extra djupkurvor utelämnades eftersom gränsen för antal sjökortsrutor nåddes.',
    'Overview cache missing: building automatically at startup; check server logs if unavailable.':
      'Översikten saknas. Den skapas automatiskt vid start. Kontrollera serverloggarna om den inte blir tillgänglig.',
    'Chart unavailable': 'Sjökortet är inte tillgängligt',
    'Chart is unreadable': 'Sjökortet kan inte läsas',
    'Map worker failed': 'Sjökortet kunde inte bearbetas',
    'Server shutting down': 'Servern stängs av',
    'Failed to fetch': 'Kunde inte hämta data',

    // Position, search and photographs.
    'Stop showing my location': 'Stäng av positionering',
    'Finding your location…': 'Söker din position…',
    'Location requires a secure connection (HTTPS or localhost) and browser support.':
      'Positionering kräver en säker anslutning (HTTPS eller localhost) och stöd i webbläsaren.',
    'Location access denied. Allow location in your browser settings to try again.':
      'Åtkomst till din position nekades. Tillåt platsåtkomst i webbläsaren och försök igen.',
    'Location request timed out; still trying…': 'Tidsgränsen för positionering nåddes. Försöker igen…',
    'Location unavailable; still trying…': 'Positionen är inte tillgänglig. Försöker igen…',
    'Enter a place name.': 'Skriv ett ortnamn.',
    'Waiting to search…': 'Väntar på att söka…',
    'Searching chart names…': 'Söker bland namn i sjökortet…',
    'Results for “{text}”': 'Träffar för ”{text}”',
    'Selected {label} · {title}': 'Vald plats: {label} · {title}',
    'Selected {label} · {title} · {n} aerial photos available at camera markers':
      'Vald plats: {label} · {title} · {n} flygbilder vid kameramarkeringarna',
    'No matching places.': 'Inga platser matchar sökningen.',
    'Search failed': 'Sökningen misslyckades',
    'Search busy; try again': 'Sökningen är upptagen. Försök igen',
    'Search worker failed': 'Sökningen kunde inte genomföras',
    'Search requires 1–100 characters': 'Sökningen måste innehålla 1–100 tecken',
    'Search requires at least one searchable character': 'Skriv minst ett sökbart tecken',
    'Search requires a base chart': 'Välj ett grundsjökort för att söka',
    'View photos': 'Visa bilder',
    'View aerial photos of {label}': 'Visa flygbilder över {label}',
    'Open aerial photos of {label}': 'Öppna flygbilder över {label}',
    'Open aerial photos of this location': 'Öppna flygbilder över platsen',
    'Perspective photograph of {label}': 'Snedbild över {label}',
    'Overhead photograph of {label}': 'Lodbild över {label}',
    'Perspective photograph of this location': 'Snedbild över platsen',
    'Overhead photograph of this location': 'Lodbild över platsen',
    '{label} · {n} photo': '{label} · {n} bild',
    '{label} · {n} photos': '{label} · {n} bilder',
    'Harbour · {n} photo': 'Hamn · {n} bild',
    'Harbour · {n} photos': 'Hamn · {n} bilder',
    'Harbour ({n})': 'Hamn ({n})',
    'Photograph {n}': 'Bild {n}',
    'Perspective aerial photo · {i} of {n}': 'Snedbild · {i} av {n}',
    'Overhead aerial photo · {i} of {n}': 'Lodbild · {i} av {n}',
    '1 photo in this area.': '1 bild i området.',
    '{n} photos in this area.': '{n} bilder i området.',
    '{n} photos in this area · zoom in to see more.': '{n} bilder i området · zooma in för att se fler.',
    'Loading photograph…': 'Läser in bild…',
    'Could not load this photograph. Select another image or try again.': 'Kunde inte läsa in bilden. Välj en annan bild eller försök igen.',
    'Finding photographs…': 'Söker bilder…',
    'No photographs in this view.': 'Inga bilder i den här vyn.',
    'No embedded photographs in this chart.': 'Det finns inga inbäddade bilder i sjökortet.',
    'Photographs unavailable for this view.': 'Bilderna är inte tillgängliga i den här vyn.',
    'Photographs hidden.': 'Bilderna är dolda.',

    // Terrain, speed and inspection.
    'WebGL unavailable · chart plane.': 'WebGL är inte tillgängligt · visar plant sjökort.',
    'Could not load 3D. Reload the page to try again.': 'Det gick inte att läsa in 3D. Ladda om sidan för att försöka igen.',
    'Chart plane · relief disabled.': 'Plant sjökort · terrängvisning avstängd.',
    'Heights appear in 3D view.': 'Höjder visas i 3D-vyn.',
    'No DEM heights in this area · chart plane.': 'Höjdmodell saknas här · visar plant sjökort.',
    'Loading terrain and seabed…': 'Läser in terräng och havsbotten…',
    'Heights unavailable here · chart plane.': 'Höjddata är inte tillgängliga här · visar plant sjökort.',
    'Partial DEM · gaps on chart plane': 'Ofullständig höjdmodell · luckor visas plant',
    'Chart DEM': 'Sjökortets höjdmodell',
    'Speed limit text': 'Fartangivelse',
    'Possible speed limit area': 'Område med möjlig fartbegränsning',
    'Speed limit area': 'Område med fartbegränsning',
    'Inferred from chart text inside this area; boundary and limit unverified':
      'Tolkat från sjökortstext i området. Gräns och högsta fart har inte verifierats.',
    'Chart text at this location; area boundary not identified': 'Sjökortstext på denna plats. Områdets gräns är okänd.',
    'Meaning not yet identified': 'Betydelsen är ännu okänd',
    'DEM and coastline disagree · elevation uncertain': 'Höjdmodellen och kustlinjen avviker · osäker höjd',
    'No DEM sample here': 'Höjdmodellen saknar värde här',
    'DEM elevation': 'Höjd enligt höjdmodell',
    'DEM depth': 'Djup enligt höjdmodell',
    'Height': 'Höjd',
    'Depth': 'Djup',
    'Point': 'Punkt',
    'Line': 'Linje',
    'Area': 'Område',
    'Feature': 'Objekt',
    'Unknown point feature': 'Okänt punktobjekt',
    'Unknown line feature': 'Okänt linjeobjekt',
    'Unknown area feature': 'Okänt ytobjekt',
    'Unknown feature feature': 'Okänt objekt',

    // Route planning. Keep warnings explicit even when space is limited.
    'Manual route': 'Manuell rutt',
    'No hazard or depth check. Not for navigation.': 'Faror och djup kontrolleras inte. Använd inte för navigering.',
    'No chart soundings found within 50 m. Depth unknown.': 'Inga djupsiffror i sjökortet inom 50 m. Djupet är okänt.',
    'Reading nearby chart soundings…': 'Läser djupsiffror nära rutten…',
    'Nearby soundings unavailable; depth unknown.': 'Djupsiffror nära rutten saknas. Djupet är okänt.',
    'Select a start point on the chart.': 'Välj en startpunkt i sjökortet.',
    'Select a start on the chart.': 'Välj en startpunkt i sjökortet.',
    'Select a destination on the chart.': 'Välj ett mål i sjökortet.',
    'Select the first route point on the chart.': 'Välj ruttens första punkt i sjökortet.',
    'Select the next route point on the chart.': 'Välj nästa ruttpunkt i sjökortet.',
    'Route has fewer than two points.': 'Rutten har färre än två punkter.',
    'Select more points or finish.': 'Välj fler punkter eller slutför rutten.',
    'Checking start point…': 'Kontrollerar startpunkten…',
    'Checking destination point…': 'Kontrollerar målet…',
    'Could not read chart data.': 'Kunde inte läsa sjökortsdata.',
    'Chart detail is incomplete at this point.': 'Sjökortets detaljuppgifter är ofullständiga här.',
    'Start is too close to land or a mapped obstacle.': 'Startpunkten är för nära land eller ett hinder i sjökortet.',
    'Destination is too close to land or a mapped obstacle.': 'Målet är för nära land eller ett hinder i sjökortet.',
    'Route area requires too many chart reads; plan shorter legs.': 'Rutten kräver för många sjökortsläsningar. Planera kortare etapper.',
    'Chart changed while reading the route area.': 'Sjökortet ändrades medan området lästes in.',
    'Chart detail is incomplete for this area; choose another chart or plan shorter legs.':
      'Sjökortsdata är ofullständiga i området. Välj ett annat sjökort eller planera kortare etapper.',
    'Reading chart data for the route…': 'Läser sjökortsdata för rutten…',
    'Calculating experimental route…': 'Beräknar experimentell rutt…',
    'Invalid route grid': 'Ogiltigt rutnät för ruttberäkning',
    'Start or destination is too close to land or a mapped obstacle.': 'Start eller mål är för nära land eller ett hinder i sjökortet.',
    'No route found within the inspected area.': 'Hittade ingen rutt i det undersökta området.',
    'Invalid route points.': 'Ogiltiga ruttpunkter.',
    'Invalid route margin.': 'Ogiltigt avstånd till hinder.',
    'Route area is too large to calculate at sufficient detail; plan shorter legs.':
      'Området är för stort för en tillräckligt detaljerad beräkning. Planera kortare etapper.',
    'Could not create route grid.': 'Kunde inte skapa rutnät för beräkningen.',
    'Route point outside the inspected area.': 'Ruttpunkten ligger utanför det undersökta området.',

    // ChartFeatures.describe() names. Original object labels are shown separately.
    'City (100,000–200,000 inhabitants)': 'Stad (100 000–200 000 invånare)',
    'Light': 'Fyr',
    'Light with unspecified mark': 'Fyr med ospecificerat sjömärke',
    'North cardinal light': 'Nordmärke med ljus',
    'South cardinal light': 'Sydmärke med ljus',
    'East cardinal light': 'Ostmärke med ljus',
    'West cardinal light': 'Västmärke med ljus',
    'Isolated danger light': 'Punktmärke med ljus',
    'Port-hand light': 'Babordsmärke med ljus',
    'Starboard-hand light': 'Styrbordsmärke med ljus',
    'Special-purpose light': 'Specialmärke med ljus',
    'Safe-water light': 'Mittledsmärke med ljus',
    'Buoy': 'Boj',
    'North cardinal buoy': 'Nordboj',
    'South cardinal buoy': 'Sydboj',
    'East cardinal buoy': 'Ostboj',
    'West cardinal buoy': 'Västboj',
    'Beacon': 'Fast sjömärke',
    'Spar buoy': 'Prick',
    'Isolated danger buoy': 'Punktboj',
    'Port-hand buoy': 'Babordsboj',
    'Starboard-hand buoy': 'Styrbordsboj',
    'Special-purpose buoy': 'Specialboj',
    'Safe-water buoy': 'Mittledsboj',
    'Offshore platform': 'Havsplattform',
    'North cardinal beacon': 'Fast nordmärke',
    'South cardinal beacon': 'Fast sydmärke',
    'East cardinal beacon': 'Fast ostmärke',
    'West cardinal beacon': 'Fast västmärke',
    'Isolated danger beacon': 'Fast punktmärke',
    'Port-hand beacon': 'Fast babordsmärke',
    'Starboard-hand beacon': 'Fast styrbordsmärke',
    'Special-purpose beacon': 'Fast specialmärke',
    'Mooring buoy': 'Förtöjningsboj',
    'Fixed point': 'Fixpunkt',
    'Pole': 'Stolpe',
    'Depth sounding': 'Djupsiffra',
    'Spot height': 'Höjdpunkt',
    'Building': 'Byggnad',
    'Chimney': 'Skorsten',
    'Church': 'Kyrka',
    'Tanks': 'Cisterner',
    'Tower': 'Torn',
    'Rock (landmark)': 'Klippa (landmärke)',
    'Triangulation point': 'Triangelpunkt',
    'Radio mast': 'Radiomast',
    'Isolated danger': 'Enstaka fara',
    'Obstruction': 'Hinder',
    'Wreck': 'Vrak',
    'Exposed wreck': 'Vrak över vattenytan',
    'Well': 'Brunn',
    'Foul ground': 'Oren botten',
    'Explosive': 'Sprängämne',
    'Fish haven': 'Fiskskydd',
    'Obstruction that covers and uncovers': 'Hinder som tidvis torrläggs',
    'Marine farm': 'Vattenbruk',
    'Dangerous rock': 'Farligt stengrund',
    'No bottom found': 'Botten nåddes inte',
    'Exposed rock': 'Sten över vattenytan',
    'Underwater rock of uncertain depth': 'Undervattenssten på osäkert djup',
    'Underwater rock (classified non-dangerous)': 'Undervattenssten (klassad som ofarlig)',
    'Shoal': 'Grund',
    'Chart label': 'Sjökortstext',
    'Centered chart label': 'Centrerad sjökortstext',
    'Miscellaneous marine point': 'Övrigt punktobjekt',
    'Recommended anchorage': 'Rekommenderad ankarplats',
    'Pilot boarding place': 'Lotsbordningsplats',
    'Yacht harbour': 'Småbåtshamn',
    'Pile': 'Påle',
    'Anchoring prohibited': 'Ankringsförbud',
    'Fishing prohibited': 'Fiskeförbud',
    'Precautionary area': 'Försiktighetsområde',
    'Radio reporting point': 'Rapporteringspunkt för radio',
    'Anchorage berths': 'Ankarplatser',
    'Rescue station': 'Sjöräddningsstation',
    'Fishing harbour': 'Fiskehamn',
    'Airport': 'Flygplats',
    'Chart information': 'Sjökortsinformation',
    'Bottom conditions': 'Bottenförhållanden',
    'Fishing information': 'Fiskeinformation',
    'Facility': 'Anläggning',
    'Miscellaneous marine line': 'Övrigt linjeobjekt',
    'Shoreline': 'Strandlinje',
    'Cartographic line': 'Kartografisk linje',
    'Road': 'Väg',
    'Clearing line': 'Frimärkeslinje',
    'Contour line': 'Höjdkurva',
    'Overhead cable': 'Luftledning',
    'Bridge': 'Bro',
    'Recommended route': 'Rekommenderad rutt',
    'Chart border': 'Sjökortsram',
    'Depth contour': 'Djupkurva',
    'Intertidal zone boundary': 'Gräns för tidvattenzon',
    'Supplementary depth contour': 'Kompletterande djupkurva',
    'Obstruction line': 'Hinderlinje',
    'Submarine cable': 'Sjökabel',
    'Submarine pipeline': 'Undervattensledning',
    'Pile barrier': 'Pålspärr',
    'Fishing stakes': 'Fiskepålar',
    'Supply pipeline area boundary': 'Gräns för ledningsområde',
    'Submarine cable area boundary': 'Gräns för sjökabelområde',
    'Dumping ground boundary': 'Gräns för dumpningsområde',
    'Explosive dumping ground boundary': 'Gräns för dumpningsområde för sprängämnen',
    'Danger area boundary': 'Gräns för farligt område',
    'Submerged construction': 'Undervattenskonstruktion',
    'Pier / jetty': 'Pir eller brygga',
    'Restriction boundary': 'Restriktionsgräns',
    'Anchoring prohibited boundary': 'Gräns för ankringsförbud',
    'Fishing prohibited boundary': 'Gräns för fiskeförbud',
    'Prohibited area boundary': 'Gräns för förbudsområde',
    'Military practice area boundary': 'Gräns för militärt övningsområde',
    'Anchoring and fishing prohibited boundary': 'Gräns för ankrings- och fiskeförbud',
    'Nature reserve boundary': 'Naturreservatsgräns',
    'Restricted area boundary': 'Gräns för restriktionsområde',
    'Minefield boundary': 'Gräns för minfält',
    'Traffic separation line': 'Trafiksepareringslinje',
    'International maritime boundary': 'Internationell sjögräns',
    'Territorial sea baseline': 'Territorialhavets baslinje',
    'Territorial sea limit': 'Territorialgräns',
    'Anchorage boundary': 'Gräns för ankringsområde',
    'Quarantine anchorage boundary': 'Gräns för karantänankarplats',
    'Fishery zone boundary': 'Fiskezonsgräns',
    'Swept area boundary': 'Gräns för svept område',
    'Traffic separation zone boundary': 'Gräns för trafiksepareringszon',
    'Exclusive economic zone limit': 'Gräns för exklusiv ekonomisk zon',
    'Established traffic direction': 'Fastställd trafikriktning',
    'Recommended traffic direction': 'Rekommenderad trafikriktning',
    'Harbour limit': 'Hamngräns',
    'Inadequately surveyed area boundary': 'Gräns för otillräckligt sjömätt område',
    'Inshore traffic zone boundary': 'Gräns för kusttrafikzon',
    'Traffic lane limit': 'Gräns för trafikstråk',
    'River channel': 'Flodfåra',
    'Submerged object': 'Föremål under vatten',
    'Chart boundary': 'Sjökortsgräns',
    'Minor depth contour': 'Mindre djupkurva',
    'Intermediate depth contour': 'Mellanliggande djupkurva',
    'Major depth contour': 'Huvuddjupkurva',
    'Chart background': 'Sjökortsbakgrund',
    'Land (non-urban)': 'Land utanför tätort',
    'Land (urban)': 'Land i tätort',
    'Chart exclusion area': 'Undantaget sjökortsområde',
    'Depth area': 'Djupområde',
    'Intertidal zone': 'Tidvattenzon',
    'Obstruction area': 'Område med hinder',
    'Submarine cable area': 'Sjökabelområde',
    'Submarine pipeline area': 'Område med undervattensledningar',
    'Pile barrier area': 'Område med pålspärrar',
    'Fishing stakes area': 'Område med fiskepålar',
    'Supply pipeline area': 'Ledningsområde',
    'Dumping ground': 'Dumpningsområde',
    'Explosive dumping ground': 'Dumpningsområde för sprängämnen',
    'Danger area': 'Farligt område',
    'Overhead cable area': 'Område med luftledningar',
    'Restriction area': 'Restriktionsområde',
    'Prohibited area': 'Förbudsområde',
    'Military practice area': 'Militärt övningsområde',
    'Anchoring and fishing prohibited': 'Ankrings- och fiskeförbud',
    'Nature reserve': 'Naturreservat',
    'Restricted area': 'Restriktionsområde',
    'Minefield': 'Minfält',
    'Miscellaneous marine area': 'Övrigt sjöområde',
    'Cartographic area': 'Kartografiskt område',
    'Traffic separation area': 'Trafiksepareringsområde',
    'International maritime boundary area': 'Område vid internationell sjögräns',
    'Territorial sea baseline area': 'Område vid territorialhavets baslinje',
    'Territorial sea limit area': 'Område vid territorialgränsen',
    'Anchorage area': 'Ankringsområde',
    'Quarantine anchorage area': 'Karantänankarplats',
    'Fishery zone': 'Fiskezon',
    'Swept area': 'Svept område',
    'Traffic separation zone': 'Trafiksepareringszon',
    'Exclusive economic zone limit area': 'Gränsområde för exklusiv ekonomisk zon',
    'Established traffic direction area': 'Område med fastställd trafikriktning',
    'Fishing area': 'Fiskeområde',
    'Fishing information area': 'Område med fiskeinformation',
  };

  const storageKey = 'bluechart.language';
  let language = 'en';
  const owns = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const known = key => owns(sv, key) ? sv[key] : key;

  const decimal = value => value.replace(/,/g, '\u00a0').replace('.', ',');
  function searchWarnings(text) {
    return text.replace(/(^| )Search index unavailable or stale for (.*?)\. Indexes build automatically at startup; if still unavailable, check the server logs\./g,
      '$1Sökindex saknas eller är inaktuellt för $2. Indexet byggs automatiskt vid start. Kontrollera serverloggarna om det fortfarande saknas.')
      .replace(/(^| )Photograph search unavailable for /g, '$1Bildsökning är inte tillgänglig för ');
  }

  // Only for the application's own preformatted status lines. Match the entire
  // message, leave unrecognized diagnostics intact, and keep source data verbatim.
  const messages = [
    [/^Detail level (\d+) \/ 24$/, 'Detaljnivå $1 / 24'],
    [/^Depth area \(blue band ([1-5])\)$/, 'Djupområde (blått intervall $1)'],
    [/^(\d+) degrees$/, (_, n) => n + (n === '1' ? ' grad' : ' grader')],
    [/^(Chart DEM|Partial DEM · gaps on chart plane) · ~(\d+) m source spacing$/,
      (_, name, spacing) => sv[name] + ' · cirka ' + spacing + ' m mellan mätpunkterna'],
    [/^(Point|Line|Area|Feature) · Type (0x[\da-f]+)$/, (_, kind, type) => sv[kind] + ' · Typ ' + type],
    [/^(Height|Depth): (-?\d+(?:\.\d+)?) m$/, (_, kind, value) => sv[kind] + ': ' + decimal(value) + ' m'],
    [/^(DEM elevation|DEM depth) ≈ (-?\d+\.\d+) m · model$/, (_, kind, value) => sv[kind] + ' ≈ ' + decimal(value) + ' m · modell'],
    [/^(\d+) decoding warnings$/, (_, n) => n + (n === '1' ? ' avkodningsvarning' : ' avkodningsvarningar')],
    [/^([\d,]+) features · (?:local overview cache|([\d,]+) tiles)\n([\d,]+) kB read · (\d+\.\d+) s$/,
      (_, count, tiles, kb, time) => decimal(count) + ' objekt · ' +
        (tiles ? decimal(tiles) + (tiles === '1' ? ' sjökortsruta' : ' sjökortsrutor') : 'lokal översikt') +
        '\n' + decimal(kb) + ' kB lästa · ' + decimal(time) + ' s'],
    [/^Could not search: (.+)$/, (_, reason) => 'Kunde inte söka. ' + known(reason)],
    [/^(\d+) results( \(first 20\))?\.(.*)$/, (_, n, limited, warnings) =>
      n + (n === '1' ? ' träff' : ' träffar') + (limited ? ' (de första 20).' : '.') + searchWarnings(warnings)],
    [/^No matching places\.( .+)$/, (_, warnings) => sv['No matching places.'] + searchWarnings(warnings)],
    [/^📷 (\d+) aerial photos? · (overhead|perspective|overhead & perspective)$/, (_, n, kind) =>
      '📷 ' + n + (n === '1' ? ' flygbild · ' : ' flygbilder · ') +
      (kind === 'overhead' ? 'lodbild' : kind === 'perspective' ? 'snedbild' : 'lod- och snedbilder')],
    [/^Your location · accuracy approximately (\d+) m$/, 'Din position · noggrannhet cirka $1 m'],
    [/^(-?\d+\.\d+) m · shallowest nearby sounding$/, (_, value) => decimal(value) + ' m · grundaste djupsiffra i närheten'],
    [/^(\d+) chart soundings? within 50 m; not the minimum depth along the route\.$/, (_, n) =>
      n + (n === '1' ? ' djupsiffra' : ' djupsiffror') + ' inom 50 m. Visar inte minsta djup längs rutten.'],
    [/^Reading chart data for the route… (\d+) areas checked$/, (_, n) =>
      sv['Reading chart data for the route…'] + ' ' + n + (n === '1' ? ' område kontrollerat' : ' områden kontrollerade')],
    [/^(.+) · margin (\d+) m · grid (\d+) m$/, '$1 · marginal $2 m · rutnät $3 m'],
    [/^(.+) Select another (start|destination) point\.$/, (_, reason, which) =>
      known(reason) + (which === 'start' ? ' Välj en annan startpunkt.' : ' Välj ett annat mål.')],
  ];

  function translateMessage(key) {
    if (key.includes('\n') && !key.includes(' features · ')) return key.split('\n').map(line => t(line)).join('\n');
    for (const [pattern, translation] of messages) {
      if (pattern.test(key)) return key.replace(pattern, translation);
    }
    return key;
  }

  function t(key, values) {
    const source = String(key ?? '');
    const text = language === 'sv'
      ? owns(sv, source) ? sv[source] : translateMessage(source)
      : source;
    if (!values) return text;
    // One pass keeps braces and replacement tokens in names literal.
    return text.replace(/\{(\w+)\}/g, (match, name) => owns(values, name) ? values[name] : match);
  }

  // Bind the actual text nodes. Replacing a list, updating a label manually or
  // removing an overlay releases its bindings without retaining detached nodes.
  const texts = new WeakMap(), attributes = new WeakMap();
  const names = ['title', 'aria-label', 'aria-valuetext', 'placeholder', 'alt'];
  const element = target => typeof target === 'string' ? document.getElementById(target) : target;

  function writeText(node, entry) {
    entry.last = entry.before + t(entry.key, entry.values) + entry.after;
    if (node.data !== entry.last) node.data = entry.last;
  }

  function set(target, key, values) {
    const node = element(target);
    if (node.childNodes.length !== 1 || node.firstChild.nodeType !== Node.TEXT_NODE) {
      node.replaceChildren(document.createTextNode(''));
    }
    const text = node.firstChild;
    const entry = {key, values, before:'', after:''};
    texts.set(text, entry);
    writeText(text, entry);
  }

  function attr(target, name, key, values) {
    if (!names.includes(name)) throw new TypeError('Unsupported translation attribute');
    const node = element(target);
    if (!attributes.has(node)) attributes.set(node, new Map());
    const last = t(key, values);
    attributes.get(node).set(name, {key, values, last});
    if (node.getAttribute(name) !== last) node.setAttribute(name, last);
  }

  function render(initial) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (initial) {
          const key = node.data.trim();
          if (!owns(sv, key) || node.parentElement.closest('script,style,textarea,[translate="no"],[contenteditable]')) continue;
          const start = node.data.indexOf(key);
          texts.set(node, {key, before:node.data.slice(0, start), after:node.data.slice(start + key.length), last:node.data});
        }
        const entry = texts.get(node);
        if (!entry) continue;
        if (node.data === entry.last) writeText(node, entry);
        else texts.delete(node);
      } else if (initial) {
        for (const name of names) {
          const key = node.getAttribute(name);
          if (key && owns(sv, key) && !node.closest('[translate="no"],[contenteditable]')) attr(node, name, key);
        }
      } else {
        const entries = attributes.get(node);
        if (entries) for (const [name, entry] of entries) {
          if (node.getAttribute(name) === entry.last) attr(node, name, entry.key, entry.values);
          else entries.delete(name);
        }
      }
    }
    document.documentElement.lang = language;
    const button = element('language');
    if (button) {
      button.textContent = language === 'en' ? 'SV' : 'EN';
      const label = language === 'en' ? 'Switch to Swedish' : 'Switch to English';
      attr(button, 'title', label);
      attr(button, 'aria-label', label);
    }
  }

  function setLanguage(next) {
    if ((next !== 'en' && next !== 'sv') || next === language) return;
    language = next;
    if (typeof document === 'undefined') return;
    try { localStorage.setItem(storageKey, language); } catch { /* Storage is optional. */ }
    render(false);
    document.dispatchEvent(new CustomEvent('chartlanguagechange', {detail:{language}}));
  }

  function start() {
    try { if (localStorage.getItem(storageKey) === 'sv') language = 'sv'; } catch { /* Keep English. */ }
    render(true);
    element('language')?.addEventListener('click', () => setLanguage(language === 'en' ? 'sv' : 'en'));
  }

  if (typeof document !== 'undefined') {
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, {once:true});
  }
  return {get language() { return language; }, setLanguage, t, set, attr};
})();
if (typeof module !== 'undefined') module.exports = ChartI18n;
