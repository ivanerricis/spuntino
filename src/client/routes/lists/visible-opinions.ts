import type { ListMember, ListPlaceDto } from '@shared/lists';

/** The opinions the caller can see, each with whose it is. */
export function visibleOpinions(place: ListPlaceDto, members: ListMember[]) {
  return place.opinions.flatMap((o) => {
    const person = members.find((m) => m.userId === o.userId);
    return person ? [{ ...o, person }] : [];
  });
}
