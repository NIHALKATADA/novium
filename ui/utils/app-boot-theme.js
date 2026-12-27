      (() => {
        const applyTheme = (value) => {
          const theme = window.AppTheme?.applyAppThemeToDocument
            ? window.AppTheme.applyAppThemeToDocument(value)
            : "dracula";
          try {
            localStorage.setItem("appTheme", theme);
          } catch {}
          return theme;
        };
        const applyHardwareAccelerationPreference = (value) => {
          if (window.AppTheme?.applyHardwareAccelerationPreferenceToDocument) {
            window.AppTheme.applyHardwareAccelerationPreferenceToDocument(
              value,
            );
          }
        };
        applyHardwareAccelerationPreference(false);
        try {
          const cachedTheme = localStorage.getItem("appTheme");
          if (cachedTheme) applyTheme(cachedTheme);
        } catch {}
        if (window.api && typeof window.api.loadPreferences === "function") {
          window.api
            .loadPreferences()
            .then((prefs) => {
              applyTheme(prefs?.appTheme);
              applyHardwareAccelerationPreference(
                prefs?.disableHardwareAcceleration,
              );
            })
            .catch(() => {});
        }
      })();
