cask "music" do
  version "1.10.3"
  sha256 "95fa7bd64d38537dfeec808984a57d4607b88ceaf736d3892aa29790365c90a4"

  url "https://github.com/archiboltmusk/music/releases/download/v#{version}/Music-1.10.0-mac-arm64.dmg"
  name "Music"
  desc "Aesthetic YouTube Music Client & Hi-Res Audio Player"
  homepage "https://github.com/archiboltmusk/music"

  app "Music.app"

  postflight do
    system_command "/usr/bin/xattr", args: ["-cr", "#{appdir}/Music.app"]
  end
end
