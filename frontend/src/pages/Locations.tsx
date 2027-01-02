import { useParams } from 'react-router'
import LocationList from '@/components/households/LocationList'

export default function Locations() {
  const { id = '' } = useParams()
  // The key starts over for another household, or what was typed for one would go to the other.
  return <LocationList key={id} householdId={id} />
}
