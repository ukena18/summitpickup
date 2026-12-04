@echo off
cd /d "%~dp0"
node scripts\build-gallery.mjs
if errorlevel 1 echo Could not update photos. Install Node.js or use the Netlify build.
pause
