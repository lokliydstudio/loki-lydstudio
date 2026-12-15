(function () {
  "use strict";

  const transliteration = Object.freeze({
    "Æ": "AE", "æ": "ae", "Ø": "O", "ø": "o", "Œ": "OE", "œ": "oe",
    "Ð": "D", "ð": "d", "Þ": "TH", "þ": "th", "Ł": "L", "ł": "l", "ß": "ss",
  });

  function ascii(value) {
    return [...String(value || "")]
      .map((character) => transliteration[character] ?? character)
      .join("")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7e]/g, "-");
  }

  function safeSegment(value) {
    return ascii(value)
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[.\-]+|[.\-]+$/g, "");
  }

  function safeFilename(value, max = 180, fallback = "fil") {
    const source = String(value || "");
    const lastDot = source.lastIndexOf(".");
    const hasExtension = lastDot > 0 && lastDot < source.length - 1;
    const rawStem = hasExtension ? source.slice(0, lastDot) : source;
    const rawExtension = hasExtension ? source.slice(lastDot + 1) : "";
    const extension = safeSegment(rawExtension).replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 20);
    const fallbackStem = safeSegment(fallback) || "fil";
    const stem = safeSegment(rawStem) || fallbackStem;
    const limit = Math.max(1, Number(max) || 180);
    if (!extension) return stem.slice(0, limit);
    const stemLimit = Math.max(1, limit - extension.length - 1);
    return `${stem.slice(0, stemLimit)}.${extension}`;
  }

  window.LokiFilenames = Object.freeze({ safeFilename });
})();
