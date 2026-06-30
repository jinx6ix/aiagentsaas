// ============================================================
// SafariSaaS Embed Widget
// Drop this script on any tour company website to auto-sync
// itineraries into their SafariSaaS account.
//
// Usage:
//   <script
//     src="https://app.safarisaas.com/embed/widget.js"
//     data-key="YOUR_API_KEY"
//     data-tenant="YOUR_TENANT_ID"
//     data-auto="true"
//   ></script>
//
// Options (data attributes):
//   data-key      — API key (required)
//   data-tenant   — Tenant UUID (required)
//   data-auto     — "true" to auto-detect itinerary pages (default: false)
//   data-selector — CSS selector for itinerary container (default: auto-detect)
//   data-debug    — "true" to log sync activity to console
// ============================================================

;(function (window, document) {
  'use strict'

  var ENDPOINT = 'https://app.safarisaas.com/api/webhook/itinerary'
  var SCRIPT = document.currentScript || (function () {
    var scripts = document.querySelectorAll('script[data-key]')
    return scripts[scripts.length - 1]
  })()

  var API_KEY = SCRIPT ? SCRIPT.getAttribute('data-key') : null
  var TENANT_ID = SCRIPT ? SCRIPT.getAttribute('data-tenant') : null
  var AUTO = SCRIPT ? SCRIPT.getAttribute('data-auto') === 'true' : false
  var SELECTOR = SCRIPT ? SCRIPT.getAttribute('data-selector') : null
  var DEBUG = SCRIPT ? SCRIPT.getAttribute('data-debug') === 'true' : false

  function log() {
    if (DEBUG) {
      var args = Array.prototype.slice.call(arguments)
      args.unshift('[SafariSaaS]')
      console.log.apply(console, args)
    }
  }

  function error() {
    var args = Array.prototype.slice.call(arguments)
    args.unshift('[SafariSaaS Error]')
    console.warn.apply(console, args)
  }

  if (!API_KEY || !TENANT_ID) {
    error('Missing data-key or data-tenant attribute. Widget not initialized.')
    return
  }

  // ── Detect if current page is an itinerary page ─────────────
  function isItineraryPage() {
    // 1. Check schema.org structured data
    var jsonLds = document.querySelectorAll('script[type="application/ld+json"]')
    for (var i = 0; i < jsonLds.length; i++) {
      try {
        var data = JSON.parse(jsonLds[i].textContent || '')
        if (data['@type'] === 'TouristTrip' || data['@type'] === 'TouristAttraction') {
          log('Detected schema.org TouristTrip markup')
          return true
        }
      } catch (e) {}
    }

    // 2. Check Open Graph type
    var ogType = document.querySelector('meta[property="og:type"]')
    if (ogType && (ogType.getAttribute('content') || '').includes('travel')) {
      log('Detected travel Open Graph type')
      return true
    }

    // 3. Check URL patterns
    var url = window.location.href.toLowerCase()
    var itineraryPatterns = [
      '/safari/', '/itinerary/', '/tour/', '/package/', '/trip/',
      'safari', 'itinerary', 'tour-package', 'game-drive',
    ]
    for (var j = 0; j < itineraryPatterns.length; j++) {
      if (url.indexOf(itineraryPatterns[j]) !== -1) {
        log('Detected itinerary URL pattern:', itineraryPatterns[j])
        return true
      }
    }

    // 4. Check page headings for safari keywords
    var headings = document.querySelectorAll('h1, h2')
    var safariKeywords = ['safari', 'game drive', 'masai mara', 'serengeti', 'amboseli', 'tsavo',
      'ngorongoro', 'kruger', 'days', 'nights', 'itinerary', 'lodge', 'camp']
    for (var k = 0; k < headings.length; k++) {
      var text = (headings[k].textContent || '').toLowerCase()
      for (var l = 0; l < safariKeywords.length; l++) {
        if (text.indexOf(safariKeywords[l]) !== -1) {
          log('Detected safari keyword in heading:', safariKeywords[l])
          return true
        }
      }
    }

    return false
  }

  // ── Extract page content ─────────────────────────────────────
  function extractContent() {
    var container = SELECTOR ? document.querySelector(SELECTOR) : null

    if (!container) {
      // Auto-detect main content area
      var candidates = ['main', 'article', '.content', '.tour-content', '.itinerary', '#content', '.entry-content']
      for (var i = 0; i < candidates.length; i++) {
        container = document.querySelector(candidates[i])
        if (container) {
          log('Using container:', candidates[i])
          break
        }
      }
    }

    if (!container) {
      container = document.body
      log('Falling back to document.body')
    }

    // Extract text, removing scripts and styles
    var clone = container.cloneNode(true)
    var unwanted = clone.querySelectorAll('script, style, nav, footer, header, .sidebar, .menu, .navigation, .breadcrumb, .comments')
    for (var j = 0; j < unwanted.length; j++) {
      unwanted[j].parentNode.removeChild(unwanted[j])
    }

    return (clone.innerText || clone.textContent || '').replace(/\s{2,}/g, ' ').trim()
  }

  // ── Send to SafariSaaS ───────────────────────────────────────
  function syncToSafariSaaS(content) {
    if (!content || content.length < 100) {
      log('Content too short to sync:', content.length, 'chars')
      return
    }

    log('Syncing', content.length, 'chars to SafariSaaS...')

    var payload = JSON.stringify({
      api_key: API_KEY,
      tenant_id: TENANT_ID,
      source_url: window.location.href,
      content: content,
    })

    // Use sendBeacon if available (non-blocking)
    if (navigator.sendBeacon) {
      var blob = new Blob([payload], { type: 'application/json' })
      var sent = navigator.sendBeacon(ENDPOINT, blob)
      log(sent ? 'Sent via sendBeacon' : 'sendBeacon failed, trying fetch')
      if (sent) return
    }

    // Fallback to fetch
    if (typeof fetch !== 'undefined') {
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      })
      .then(function (res) {
        if (res.ok) {
          log('Synced successfully')
        } else {
          log('Sync failed with status:', res.status)
        }
      })
      .catch(function (err) {
        log('Sync fetch error:', err.message)
      })
      return
    }

    // Legacy XMLHttpRequest fallback
    var xhr = new XMLHttpRequest()
    xhr.open('POST', ENDPOINT, true)
    xhr.setRequestHeader('Content-Type', 'application/json')
    xhr.send(payload)
    log('Sent via XMLHttpRequest')
  }

  // ── Public API ───────────────────────────────────────────────
  window.SafariSaaS = {
    // Manual sync — call from your own JS
    sync: function (selector) {
      if (selector) SELECTOR = selector
      var content = extractContent()
      syncToSafariSaaS(content)
    },

    // Check if current page would be auto-synced
    isItinerary: function () {
      return isItineraryPage()
    },

    // Configure after load
    configure: function (opts) {
      if (opts.debug) DEBUG = true
      if (opts.selector) SELECTOR = opts.selector
      if (opts.auto !== undefined) AUTO = opts.auto
    },
  }

  // ── Auto-detect and sync on page load ───────────────────────
  if (AUTO) {
    function onLoad() {
      if (isItineraryPage()) {
        log('Auto-detected itinerary page, syncing...')
        var content = extractContent()
        syncToSafariSaaS(content)
      } else {
        log('Not an itinerary page, skipping sync')
      }
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      setTimeout(onLoad, 500) // Small delay to let page fully render
    } else {
      document.addEventListener('DOMContentLoaded', onLoad)
    }
  }

  log('SafariSaaS widget initialized. Tenant:', TENANT_ID, '| Auto:', AUTO)

})(window, document)
