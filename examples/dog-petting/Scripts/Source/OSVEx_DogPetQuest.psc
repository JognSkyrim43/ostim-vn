Scriptname OSVEx_DogPetQuest extends Quest
{Dog petting example (examples/dog-petting): starts with the game and gives the player the perk that puts "Pet" on
 dogs. A perk added this way stays in the save, so this runs once.}

Perk Property PetPerk Auto

Event OnInit()
	Actor player = Game.GetPlayer()
	if !player.HasPerk(PetPerk)
		player.AddPerk(PetPerk)
	endif
EndEvent
