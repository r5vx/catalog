# Catalog's own "Updating" window, from the moment Catalog closes to install an update until the
# new version's window opens (electron/main.cjs showUpdatingWindow). Windows' installer used to
# take over for the second half, in its own grey look (owner, 2026-12-04). The installer now runs
# without a window, and this one shows instead. It is copied out of the install folder first, since
# that folder is what the update replaces, and it uses only what Windows has (WPF).
#
# The bar is the install itself: the install folder's size against what it was before. The
# installer first removes the old files, then writes the new ones; until the removal is seen the bar
# just moves, with no made-up number. Plain ASCII only: Windows PowerShell reads this file in the
# computer's own code page.
param(
	[string]$InstallDir = '',
	[int]$OldPid = 0,
	[string]$Version = '',
	[string]$Icon = '',
	[switch]$NeedsPermission,
	# Draws the window into this picture and stops, without showing it (for checking the look).
	[string]$Snapshot = '',
	# For testing: the window off the screen, and each thing it says written to this file.
	[string]$TestLog = ''
)

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Updating Catalog" Width="420" Height="176" WindowStyle="None" AllowsTransparency="True"
        Background="Transparent" ResizeMode="NoResize" WindowStartupLocation="CenterScreen"
        Topmost="True" ShowInTaskbar="True">
  <Border x:Name="Card" CornerRadius="16" Background="#18141C" BorderBrush="#40ED83BE" BorderThickness="1" Padding="26,22,26,20">
    <Grid>
      <Grid.RowDefinitions>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="*"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
      </Grid.RowDefinitions>
      <StackPanel Orientation="Horizontal">
        <Image x:Name="Logo" Width="42" Height="42" Margin="0,0,14,0" RenderOptions.BitmapScalingMode="HighQuality"/>
        <StackPanel VerticalAlignment="Center">
          <TextBlock Text="Updating Catalog" Foreground="White" FontSize="19" FontWeight="SemiBold" FontFamily="Segoe UI"/>
          <TextBlock x:Name="Ver" Foreground="#8CFFFFFF" FontSize="12.5" FontFamily="Segoe UI" Margin="0,1,0,0"/>
        </StackPanel>
      </StackPanel>
      <Border Grid.Row="2" Height="6" CornerRadius="3" Background="#2C2533" Margin="0,0,0,12" ClipToBounds="True">
        <Grid x:Name="Track">
          <Border x:Name="Fill" HorizontalAlignment="Left" Width="0" CornerRadius="3" Background="#ED83BE"/>
        </Grid>
      </Border>
      <TextBlock x:Name="Status" Grid.Row="3" Foreground="#B3FFFFFF" FontSize="13" FontFamily="Segoe UI" Text="Closing Catalog"/>
    </Grid>
  </Border>
</Window>
'@

$window = [Windows.Markup.XamlReader]::Parse($xaml)
$logo = $window.FindName('Logo')
$ver = $window.FindName('Ver')
$fill = $window.FindName('Fill')
$track = $window.FindName('Track')
$status = $window.FindName('Status')

if ($Icon -and (Test-Path -LiteralPath $Icon)) {
	try { $logo.Source = New-Object System.Windows.Media.Imaging.BitmapImage (New-Object System.Uri $Icon) } catch {}
}
$ver.Text = if ($Version) { "Version $Version" } else { '' }

# Width of the track, for the fill (it isn't laid out until shown).
$trackWidth = 366

if ($Snapshot) {
	$status.Text = 'Installing  63%'
	$fill.Width = $trackWidth * 0.63
	$card = $window.FindName('Card')
	$window.Content = $null
	$card.Measure((New-Object System.Windows.Size 420, 176))
	$card.Arrange((New-Object System.Windows.Rect 0, 0, 420, 176))
	$card.UpdateLayout()
	$bitmap = New-Object System.Windows.Media.Imaging.RenderTargetBitmap 840, 352, 192, 192, ([System.Windows.Media.PixelFormats]::Pbgra32)
	$bitmap.Render($card)
	$encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
	$encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
	$stream = [System.IO.File]::Create($Snapshot)
	$encoder.Save($stream)
	$stream.Close()
	exit
}

function Get-FolderBytes {
	if (-not $InstallDir -or -not (Test-Path -LiteralPath $InstallDir)) { return 0 }
	$sum = (Get-ChildItem -LiteralPath $InstallDir -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
	if ($sum) { return [double]$sum } else { return 0 }
}

$script:before = Get-FolderBytes
$script:removed = $false
$script:moving = 0
$script:failed = $false
$started = Get-Date

$window.Add_MouseLeftButtonDown({
	if ($script:failed) { $window.Close() } else { try { $window.DragMove() } catch {} }
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(600)
$timer.Add_Tick({
	$elapsed = ((Get-Date) - $started).TotalSeconds
	# The new Catalog's window is up: done.
	$fresh = Get-Process -Name Catalog -ErrorAction SilentlyContinue | Where-Object {
		$_.Id -ne $OldPid -and $_.MainWindowHandle -ne 0 -and (-not $InstallDir -or ($_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase)))
	}
	if ($fresh) {
		$timer.Stop()
		if ($TestLog) { Add-Content -LiteralPath $TestLog -Value ('{0:N1}s closed: the new Catalog opened' -f $elapsed) }
		$window.Close()
		return
	}

	if ($elapsed -gt 300) {
		$timer.Stop()
		$script:failed = $true
		$fill.Width = 0
		$status.Text = "Catalog didn't reopen. Open it from the Start menu."
		return
	}

	if ($OldPid -and (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) {
		$status.Text = 'Closing Catalog'
		return
	}

	$size = Get-FolderBytes
	if ($script:before -gt 0 -and $size -lt $script:before * 0.5) { $script:removed = $true }
	if ($script:removed) {
		$share = [Math]::Min(1.0, $size / $script:before)
		$fill.HorizontalAlignment = 'Left'
		$fill.Margin = '0'
		$fill.Width = $trackWidth * $share
		$percent = [Math]::Round($share * 100)
		$status.Text = if ($percent -ge 99) { 'Opening Catalog' } else { "Installing  $percent%" }
	} else {
		$status.Text = if ($NeedsPermission) { 'Approve the Windows prompt if shown' } else { 'Installing' }
	}
})

# Until the install can be measured: a short piece moving along the track.
$anim = New-Object System.Windows.Threading.DispatcherTimer
$anim.Interval = [TimeSpan]::FromMilliseconds(30)
$anim.Add_Tick({
	if ($script:removed -or $script:failed) { $anim.Stop(); $fill.Margin = '0'; return }
	$script:moving = ($script:moving + 5) % ($trackWidth + 90)
	$fill.Width = 90
	$fill.Margin = "$($script:moving - 90),0,0,0"
})

if ($TestLog) {
	$window.WindowStartupLocation = 'Manual'
	$window.Left = -20000
	$window.Topmost = $false
	$said = ''
	$logTimer = New-Object System.Windows.Threading.DispatcherTimer
	$logTimer.Interval = [TimeSpan]::FromMilliseconds(200)
	$logTimer.Add_Tick({ if ($status.Text -ne $script:said) { $script:said = $status.Text; Add-Content -LiteralPath $TestLog -Value ("{0:N1}s {1}" -f ((Get-Date) - $started).TotalSeconds, $status.Text) } })
	$logTimer.Start()
}

$window.Add_ContentRendered({ $timer.Start(); $anim.Start() })
[void]$window.ShowDialog()
