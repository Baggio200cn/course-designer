Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = 'MoMA 密钥安全填写（仅保存在本机）'
$form.Width = 570
$form.Height = 240
$form.StartPosition = 'CenterScreen'
$label = New-Object System.Windows.Forms.Label
$label.Text = '请填写 MoMA API Key。保存后仅本机当前 Windows 用户可以解密。'
$label.SetBounds(20,20,520,40)
$inputBox = New-Object System.Windows.Forms.TextBox
$inputBox.UseSystemPasswordChar = $true
$inputBox.SetBounds(20,65,510,30)
$button = New-Object System.Windows.Forms.Button
$button.Text = '加密保存'
$button.SetBounds(20,110,190,35)
$statusLabel = New-Object System.Windows.Forms.Label
$statusLabel.SetBounds(20,155,510,40)
$button.Add_Click({
  try {
    if ([string]::IsNullOrWhiteSpace($inputBox.Text)) { throw 'Key is empty.' }
    $secretDir = Join-Path $env:LOCALAPPDATA 'Yuke\secrets'
    [void][System.IO.Directory]::CreateDirectory($secretDir)
    $secureValue = ConvertTo-SecureString $inputBox.Text.Trim() -AsPlainText -Force
    $encryptedValue = ConvertFrom-SecureString $secureValue
    [System.IO.File]::WriteAllText((Join-Path $secretDir 'moma.dpapi'), $encryptedValue)
    $inputBox.Clear()
    $secureValue.Dispose()
    $statusLabel.Text = '已保存成功，无需重复输入。尚未上传服务器。'
    $button.Enabled = $false
    $inputBox.Enabled = $false
    [void][System.Windows.Forms.MessageBox]::Show('密钥已在本机加密保存成功，无需再次输入。', '保存成功')
    $form.Close()
  } catch { $statusLabel.Text = '保存失败，请确认已填写密钥并有目录写入权限。' }
})
$form.Controls.AddRange(@($label,$inputBox,$button,$statusLabel))
[void]$form.ShowDialog()
$form.Dispose()
