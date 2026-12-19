; Use the standard electron-builder NSIS installer, with one post-copy hook.
!macro customInstall
  ; A silent verified update must keep its installer until the updater has
  ; checked the installed version and publisher and completed rollback handling.
  IfSilent control_cleanup_done
  IfFileExists "$INSTDIR\resources\helper\ControlInput.exe" 0 control_cleanup_done
  Push $0
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  DetailPrint "Scheduling cleanup of this installer after successful setup."
  ClearErrors
  ExecShell "open" "$INSTDIR\resources\helper\ControlInput.exe" '--cleanup-installer $0 "$EXEPATH" "${VERSION}"' SW_HIDE
  ClearErrors
  Pop $0
  control_cleanup_done:
!macroend
