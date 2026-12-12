<#
	The signing files for the iPhone app's TestFlight builds, made on this Windows PC (Apple's own way
	needs a Mac). Every step is in ios/TESTFLIGHT.md; this script does the parts that need typing.

	Everything goes in one private folder, OUTSIDE the catalog folder so none of it can end up on GitHub:
	  Documents\Catalog iPhone signing

	  request          makes catalog.key (stays here, never upload it) and catalog.csr (upload to Apple)
	  finish           turns Apple's distribution.cer + catalog.key into Catalog.p12 with a new password
	  copy cert        puts Catalog.p12 on the clipboard, ready to paste as IOS_DIST_CERT_P12
	  copy password    the .p12's password                              IOS_DIST_CERT_PASSWORD
	  copy profile     the newest .mobileprovision (this folder or Downloads)  IOS_PROFILE
	  copy key         the newest AuthKey_….p8 (this folder or Downloads)      ASC_KEY_P8
	  copy keyid       the key's id, from that file's name                     ASC_KEY_ID

	Run from the catalog folder, for example:
	  powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 request
#>
param(
	[Parameter(Position = 0)][ValidateSet('request', 'finish', 'copy')][string]$Step = 'request',
	[Parameter(Position = 1)][ValidateSet('', 'cert', 'password', 'profile', 'key', 'keyid')][string]$What = '',
	[string]$Folder = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Catalog iPhone signing'),
	# Shows how long the value is instead of putting it on the clipboard (for testing the script).
	[switch]$Check
)

$ErrorActionPreference = 'Stop'
$downloads = Join-Path $env:USERPROFILE 'Downloads'

function Find-OpenSsl {
	$found = Get-Command openssl -ErrorAction SilentlyContinue
	if ($found) { return $found.Source }
	foreach ($place in @(
			"$env:ProgramFiles\Git\usr\bin\openssl.exe",
			"$env:ProgramFiles\Git\mingw64\bin\openssl.exe",
			"${env:ProgramFiles(x86)}\Git\usr\bin\openssl.exe")) {
		if ($place -and (Test-Path $place)) { return $place }
	}
	throw 'OpenSSL not found. It comes with Git for Windows (git-scm.com): install that, then run this again.'
}

function Invoke-OpenSsl {
	param([string[]]$Arguments)
	& $script:openssl @Arguments
	if ($LASTEXITCODE -ne 0) { throw "OpenSSL stopped: openssl $($Arguments[0]) ($LASTEXITCODE)" }
}

# The newest file matching a pattern, in the signing folder or Downloads.
function Find-Newest {
	param([string]$Pattern, [string]$Name)
	$files = @(Get-ChildItem -Path $Folder, $downloads -Filter $Pattern -File -ErrorAction SilentlyContinue |
		Sort-Object LastWriteTime -Descending)
	if ($files.Count -eq 0) { throw "No $Name ($Pattern) in `"$Folder`" or Downloads." }
	return $files[0]
}

function Send-ToClipboard {
	param([string]$Value, [string]$Secret)
	if ($Check) {
		Write-Host "$Secret would be $($Value.Length) characters."
		return
	}
	Set-Clipboard -Value $Value
	Write-Host "Copied. On GitHub, paste it as the secret named $Secret."
}

New-Item -ItemType Directory -Force -Path $Folder | Out-Null
$key = Join-Path $Folder 'catalog.key'
$csr = Join-Path $Folder 'catalog.csr'
$p12 = Join-Path $Folder 'Catalog.p12'
$passwordFile = Join-Path $Folder 'Catalog.p12 password.txt'

switch ($Step) {
	'request' {
		$script:openssl = Find-OpenSsl
		if (Test-Path $key) {
			Write-Host "catalog.key is already there, so it's kept (a new one wouldn't match a certificate made from the old request)."
		} else {
			Invoke-OpenSsl @('genrsa', '-out', $key, '2048')
		}
		Invoke-OpenSsl @('req', '-new', '-key', $key, '-out', $csr, '-subj', '/CN=Catalog iPhone app')
		Write-Host ''
		Write-Host "Made: $csr"
		Write-Host 'Upload catalog.csr on Apple''s certificate page (ios/TESTFLIGHT.md, step 3).'
		Write-Host 'Keep catalog.key in this folder: the certificate only works with it.'
		Start-Process explorer.exe $Folder
	}

	'finish' {
		$script:openssl = Find-OpenSsl
		if (-not (Test-Path $key)) { throw 'catalog.key is missing: run "request" first, on this PC.' }
		$cer = Find-Newest -Pattern '*.cer' -Name "Apple's certificate"
		Write-Host "Using $($cer.FullName)"
		$pem = Join-Path $Folder 'distribution.pem'
		Invoke-OpenSsl @('x509', '-inform', 'DER', '-in', $cer.FullName, '-out', $pem)

		# The certificate must belong to this key (made from this PC's catalog.csr).
		$certKey = & $script:openssl x509 -noout -modulus -in $pem
		$ownKey = & $script:openssl rsa -noout -modulus -in $key
		if ($certKey -ne $ownKey) {
			throw "That certificate wasn't made from this folder's catalog.csr. Make a new one on Apple's site from catalog.csr."
		}

		$chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray()
		$password = -join (1..24 | ForEach-Object { $chars | Get-Random })
		$env:CATALOG_P12_PASSWORD = $password
		# Older (SHA1/3DES) packing: macOS's keychain can't open what OpenSSL 3 packs by default.
		Invoke-OpenSsl @('pkcs12', '-export', '-inkey', $key, '-in', $pem, '-out', $p12,
			'-name', 'Catalog iPhone distribution', '-passout', 'env:CATALOG_P12_PASSWORD',
			'-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1')
		Remove-Item Env:\CATALOG_P12_PASSWORD
		Set-Content -Path $passwordFile -Value $password -Encoding Ascii -NoNewline
		Remove-Item $pem
		Write-Host ''
		Write-Host "Made: $p12 (its password is in `"$passwordFile`")."
		Write-Host 'Next: copy cert, then copy password (ios/TESTFLIGHT.md, step 6).'
	}

	'copy' {
		switch ($What) {
			'cert' {
				if (-not (Test-Path $p12)) { throw 'Catalog.p12 is missing: run "finish" first.' }
				Send-ToClipboard -Value ([Convert]::ToBase64String([IO.File]::ReadAllBytes($p12))) -Secret 'IOS_DIST_CERT_P12'
			}
			'password' {
				if (-not (Test-Path $passwordFile)) { throw 'The password file is missing: run "finish" first.' }
				Send-ToClipboard -Value (Get-Content -Path $passwordFile -Raw).Trim() -Secret 'IOS_DIST_CERT_PASSWORD'
			}
			'profile' {
				$provision = Find-Newest -Pattern '*.mobileprovision' -Name 'provisioning profile'
				Write-Host "Using $($provision.FullName)"
				Send-ToClipboard -Value ([Convert]::ToBase64String([IO.File]::ReadAllBytes($provision.FullName))) -Secret 'IOS_PROFILE'
			}
			'key' {
				$p8 = Find-Newest -Pattern 'AuthKey_*.p8' -Name 'App Store Connect API key'
				Write-Host "Using $($p8.FullName)"
				Send-ToClipboard -Value (Get-Content -Path $p8.FullName -Raw).Trim() -Secret 'ASC_KEY_P8'
			}
			'keyid' {
				$p8 = Find-Newest -Pattern 'AuthKey_*.p8' -Name 'App Store Connect API key'
				Send-ToClipboard -Value ($p8.BaseName -replace '^AuthKey_', '') -Secret 'ASC_KEY_ID'
			}
			default { throw 'Copy what? cert, password, profile, key or keyid.' }
		}
	}
}
