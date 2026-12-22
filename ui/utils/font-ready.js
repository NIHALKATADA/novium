      (() => {
        let readyMarked = false;
        const markReady = () => {
          if (readyMarked) return;
          readyMarked = true;
          try {
            document.documentElement.classList.add("fa-ready");
          } catch {}
        };
        const isReady = () => {
          try {
            if (!document.fonts || typeof document.fonts.check !== "function") {
              return true;
            }
            return (
              document.fonts.check('16px "Font Awesome 6 Free"') ||
              document.fonts.check("16px FontAwesome")
            );
          } catch {
            return true;
          }
        };

        const primeFonts = async () => {
          try {
            if (!document.fonts || typeof document.fonts.load !== "function") {
              return;
            }
            await Promise.allSettled([
              document.fonts.load('900 16px "Font Awesome 6 Free"'),
              document.fonts.load('400 16px "Font Awesome 6 Free"'),
            ]);
          } catch {}
        };

        const bootstrap = async () => {
          if (isReady()) {
            markReady();
            return;
          }

          await primeFonts();
          if (isReady()) {
            markReady();
            return;
          }

          try {
            if (document.fonts && document.fonts.ready) {
              await Promise.race([
                document.fonts.ready,
                new Promise((resolve) => setTimeout(resolve, 1200)),
              ]);
            }
          } catch {}

          // Prevent permanent fallback mode if font checks lag or fail to report.
          markReady();
        };

        bootstrap();
      })();
