' Arranca home-downloader.mjs sin ventana (lo lanza la tarea de Windows "Ezy Descargas") y lo vuelve a abrir si se cierra
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
Set shell = CreateObject("WScript.Shell")
Do
  code = shell.Run("node """ & dir & "\home-downloader.mjs""", 0, True)
  If code = 0 Then Exit Do ' ya hay otra copia en marcha
  WScript.Sleep 10000
Loop
