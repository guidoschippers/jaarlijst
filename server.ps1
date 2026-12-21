# Small static file server for the showcase. Only reachable from this computer.
param([switch]$NoBrowser, [int]$Port = 8888)

$url = "http://127.0.0.1:$port/"
$files = @{
    '/'           = @('index.html', 'text/html; charset=utf-8')
    '/playlist'   = @('playlist.html', 'text/html; charset=utf-8')
    '/callback'   = @('playlist.html', 'text/html; charset=utf-8')
    '/style.css'  = @('style.css',  'text/css; charset=utf-8')
    '/app.js'     = @('app.js',     'text/javascript; charset=utf-8')
    '/spotify.js' = @('spotify.js', 'text/javascript; charset=utf-8')
    '/player.js'  = @('player.js',  'text/javascript; charset=utf-8')
    '/demo.js'    = @('demo.js',    'text/javascript; charset=utf-8')
    '/home.js'    = @('home.js',    'text/javascript; charset=utf-8')
    '/qr.js'      = @('qr.js',      'text/javascript; charset=utf-8')
    '/albums.js'  = @('albums.js',  'text/javascript; charset=utf-8')
    '/config.js'  = @('config.js',  'text/javascript; charset=utf-8')
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
try {
    $listener.Start()
} catch {
    Write-Host "Kan niet starten op $url"
    Write-Host "Waarschijnlijk draait de jaarlijst al in een ander venster, of gebruikt een ander programma poort $port."
    Write-Host $_.Exception.Message
    if (-not $NoBrowser) { Start-Process $url; Start-Sleep -Seconds 10 }
    exit 1
}

Write-Host "De jaarlijst draait op $url"
Write-Host "Laat dit venster open tijdens de presentatie. Sluit het als je klaar bent."
if (-not $NoBrowser) { Start-Process $url }

try {
    while ($listener.IsListening) {
        # Wait in short steps so Ctrl+C keeps working.
        $pending = $listener.GetContextAsync()
        while (-not $pending.AsyncWaitHandle.WaitOne(250)) { }
        $context = $pending.GetAwaiter().GetResult()
        $response = $context.Response
        try {
            $entry = $files[$context.Request.Url.AbsolutePath]
            if ($entry) {
                $bytes = [System.IO.File]::ReadAllBytes((Join-Path $PSScriptRoot $entry[0]))
                $response.ContentType = $entry[1]
                $response.Headers.Add('Cache-Control', 'no-store')
                $response.ContentLength64 = $bytes.Length
                $response.OutputStream.Write($bytes, 0, $bytes.Length)
            } else {
                $response.StatusCode = 404
            }
        } catch {
            Write-Host "Fout bij $($context.Request.Url.AbsolutePath): $($_.Exception.Message)"
        } finally {
            try { $response.Close() } catch { }
        }
    }
} finally {
    $listener.Stop()
}
