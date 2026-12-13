' Arranca home-downloader.mjs sin ventana (lo lanza la tarea de Windows "Ezy Descargas")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
WScript.Quit CreateObject("WScript.Shell").Run("node """ & dir & "\home-downloader.mjs""", 0, True)
