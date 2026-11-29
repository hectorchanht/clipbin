import { useColorMode, useColorModeValue } from "@chakra-ui/react"
import { IconButton } from "@astryxdesign/core"
import { Moon, Sun } from "lucide-react"
import * as React from "react"
import AstryxScope from "./Components/AstryxScope"

/** Header theme toggle — icon only, no text label needed.
 *  The button is Astryx (wave step 5); Chakra still owns the color
 *  mode itself, and the Astryx scope's tokens follow it (see
 *  src/theme/astryx-scope.css). */
export const ColorModeSwitcher: React.FC = () => {
  const { toggleColorMode } = useColorMode()
  const label = useColorModeValue("Switch to dark mode", "Switch to light mode")
  const SwitchIcon = useColorModeValue(Moon, Sun)

  return (
    <AstryxScope style={{ display: "contents" }}>
      <IconButton
        size="sm"
        variant="secondary"
        onClick={toggleColorMode}
        icon={<SwitchIcon size={20} />}
        label={label}
        tooltip={label}
      />
    </AstryxScope>
  )
}
